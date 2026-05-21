import { useEffect, useRef, useState } from "react";

type PositionId = "P" | "C" | "1B" | "2B" | "3B" | "SS" | "LF" | "LCF" | "RCF" | "RF";

type FieldPosition = {
  id: PositionId;
  label: string;
  x: number;
  y: number;
};

type Assignment = Record<PositionId, string>;

type PlayerStats = {
  ab: number;
  bb: number;
  h: number;
  pa: number;
  r: number;
  rbi: number;
  so: number;
};

type GameState = {
  balls: number;
  battingOrder: string[];
  currentBatter: number;
  opponentName: string;
  opponentScore: number;
  outs: number;
  pendingRbi: number;
  runScorer: string;
  strikes: number;
  teamScore: number;
};

type LineupState = {
  activeInning: number;
  assignments: Assignment[];
  game: GameState;
  gameDate: string;
  players: string[];
  playerStats: Record<string, PlayerStats>;
  teamName: string;
};

type SyncRole = "primary" | "viewer";
type SyncStatus = "connecting" | "connected" | "offline";

type SyncConfig = {
  primaryKey: string;
  requestedRole: SyncRole;
  roomId: string;
  wsUrl: string;
};

type ServerMessage =
  | {
      type: "room:joined";
      roomId: string;
      role: SyncRole;
      state: unknown | null;
    }
  | {
      type: "state:updated";
      roomId: string;
      state: unknown;
    }
  | {
      type: "error";
      message: string;
    };

const positions: FieldPosition[] = [
  { id: "P", label: "Pitcher", x: 50, y: 67 },
  { id: "C", label: "Catcher", x: 50, y: 89 },
  { id: "1B", label: "First Base", x: 66, y: 64 },
  { id: "2B", label: "Second Base", x: 58, y: 53 },
  { id: "3B", label: "Third Base", x: 34, y: 64 },
  { id: "SS", label: "Shortstop", x: 42, y: 53 },
  { id: "LF", label: "Left Field", x: 25, y: 35 },
  { id: "LCF", label: "Left Center", x: 40, y: 26 },
  { id: "RCF", label: "Right Center", x: 60, y: 26 },
  { id: "RF", label: "Right Field", x: 75, y: 35 },
];

const inningCount = 6;
const storageKey = "baseball-pen-lineup-v3";

function getSyncConfig(): SyncConfig {
  const params = new URLSearchParams(window.location.search);
  const team = params.get("team")?.trim() || "default-team";
  const game = params.get("game")?.trim() || new Date().toISOString().slice(0, 10);
  const requestedRole = params.get("role") === "primary" ? "primary" : "viewer";
  const configuredUrl = import.meta.env.VITE_SYNC_WS_URL as string | undefined;
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = configuredUrl || `${protocol}//${window.location.hostname}:8787`;

  return {
    primaryKey: params.get("primaryKey") || "",
    requestedRole,
    roomId: `${team}:${game}`,
    wsUrl,
  };
}

function createEmptyAssignment(): Assignment {
  return Object.fromEntries(positions.map((position) => [position.id, ""])) as Assignment;
}

function createEmptyStats(): PlayerStats {
  return {
    ab: 0,
    bb: 0,
    h: 0,
    pa: 0,
    r: 0,
    rbi: 0,
    so: 0,
  };
}

function createStatsMap(players: string[]): Record<string, PlayerStats> {
  return Object.fromEntries(players.map((player) => [player, createEmptyStats()]));
}

function createDefaultGame(players: string[]): GameState {
  return {
    balls: 0,
    battingOrder: [...players],
    currentBatter: 0,
    opponentName: "Opponent",
    opponentScore: 0,
    outs: 0,
    pendingRbi: 0,
    runScorer: players[0] ?? "",
    strikes: 0,
    teamScore: 0,
  };
}

function createDefaultState(): LineupState {
  const assignments = Array.from({ length: inningCount }, createEmptyAssignment);
  const players: string[] = [];

  return {
    activeInning: 0,
    assignments,
    game: createDefaultGame(players),
    gameDate: new Date().toISOString().slice(0, 10),
    players,
    playerStats: createStatsMap(players),
    teamName: "Team",
  };
}

function normalizeAssignments(input: unknown): Assignment[] {
  const source = Array.isArray(input) ? input : [];

  return Array.from({ length: inningCount }, (_, inningIndex) => {
    const inning = typeof source[inningIndex] === "object" && source[inningIndex] !== null
      ? (source[inningIndex] as Partial<Assignment>)
      : {};

    return Object.fromEntries(
      positions.map((position) => [position.id, inning[position.id] ?? ""]),
    ) as Assignment;
  });
}

function normalizeStats(
  players: string[],
  input: unknown,
): Record<string, PlayerStats> {
  const source =
    typeof input === "object" && input !== null ? (input as Record<string, Partial<PlayerStats>>) : {};

  return Object.fromEntries(
    players.map((player) => [
      player,
      {
        ab: Number(source[player]?.ab) || 0,
        bb: Number(source[player]?.bb) || 0,
        h: Number(source[player]?.h) || 0,
        pa: Number(source[player]?.pa) || 0,
        r: Number(source[player]?.r) || 0,
        rbi: Number(source[player]?.rbi) || 0,
        so: Number(source[player]?.so) || 0,
      },
    ]),
  );
}

function normalizeBattingOrder(players: string[], input: unknown): string[] {
  const source = Array.isArray(input) ? input.filter((value): value is string => typeof value === "string") : [];
  const survivors = source.filter((player) => players.includes(player));
  const missing = players.filter((player) => !survivors.includes(player));
  return [...survivors, ...missing];
}

function normalizeGame(players: string[], input: unknown): GameState {
  const fallback = createDefaultGame(players);
  const source = typeof input === "object" && input !== null ? (input as Partial<GameState>) : {};
  const battingOrder = normalizeBattingOrder(players, source.battingOrder);
  const currentBatter = clampNumber(source.currentBatter, 0, Math.max(battingOrder.length - 1, 0));
  const runScorer = battingOrder.includes(source.runScorer ?? "")
    ? (source.runScorer as string)
    : (battingOrder[0] ?? "");

  return {
    balls: clampNumber(source.balls, 0, 3),
    battingOrder,
    currentBatter,
    opponentName: source.opponentName || fallback.opponentName,
    opponentScore: clampMin(source.opponentScore),
    outs: clampNumber(source.outs, 0, 3),
    pendingRbi: clampNumber(source.pendingRbi, 0, 4),
    runScorer,
    strikes: clampNumber(source.strikes, 0, 2),
    teamScore: clampMin(source.teamScore),
  };
}

function getInitialState(): LineupState {
  const fallback = createDefaultState();
  const saved = window.localStorage.getItem(storageKey);

  if (!saved) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(saved) as Partial<LineupState>;
    const players = Array.isArray(parsed.players) ? parsed.players.filter(Boolean) : fallback.players;
    const activeInning = clampNumber(parsed.activeInning, 0, inningCount - 1);

    return {
      activeInning,
      assignments: normalizeAssignments(parsed.assignments),
      game: normalizeGame(players, parsed.game),
      gameDate: parsed.gameDate || fallback.gameDate,
      players,
      playerStats: normalizeStats(players, parsed.playerStats),
      teamName: parsed.teamName || fallback.teamName,
    };
  } catch {
    return fallback;
  }
}

function normalizeLineup(input: unknown): LineupState {
  const fallback = createDefaultState();
  const source = typeof input === "object" && input !== null ? (input as Partial<LineupState>) : {};
  const players = Array.isArray(source.players) ? source.players.filter(Boolean) : fallback.players;
  const activeInning = clampNumber(source.activeInning, 0, inningCount - 1);

  return {
    activeInning,
    assignments: normalizeAssignments(source.assignments),
    game: normalizeGame(players, source.game),
    gameDate: source.gameDate || fallback.gameDate,
    players,
    playerStats: normalizeStats(players, source.playerStats),
    teamName: source.teamName || fallback.teamName,
  };
}

function parsePlayers(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/\r?\n|,/)
        .map((player) => player.trim())
        .filter(Boolean),
    ),
  );
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${value}T12:00:00`));
}

function clampNumber(value: unknown, min: number, max: number): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(numeric)) {
    return min;
  }
  return Math.min(Math.max(numeric, min), max);
}

function clampMin(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(numeric)) {
    return 0;
  }
  return Math.max(numeric, 0);
}

function getDisplayOrder(order: string[]): string[] {
  return order.filter(Boolean);
}

function getCurrentBatter(game: GameState): string {
  return getDisplayOrder(game.battingOrder)[game.currentBatter] ?? "";
}

function getNextBatterIndex(order: string[], currentIndex: number): number {
  const activeOrder = getDisplayOrder(order);

  if (activeOrder.length === 0) {
    return 0;
  }

  return (currentIndex + 1) % activeOrder.length;
}

function updateCurrentBatterStats(
  lineup: LineupState,
  updater: (stats: PlayerStats) => PlayerStats,
): LineupState {
  const batter = getCurrentBatter(lineup.game);

  if (!batter) {
    return lineup;
  }

  return {
    ...lineup,
    playerStats: {
      ...lineup.playerStats,
      [batter]: updater(lineup.playerStats[batter] ?? createEmptyStats()),
    },
  };
}

export function App() {
  const [syncConfig] = useState(() => getSyncConfig());
  const [lineup, setLineup] = useState<LineupState>(() => getInitialState());
  const [playersText, setPlayersText] = useState(() => getInitialState().players.join("\n"));
  const [copyLabel, setCopyLabel] = useState("Copy");
  const [isFieldExpanded, setIsFieldExpanded] = useState(false);
  const [rosterStatus, setRosterStatus] = useState("Saved");
  const [syncRole, setSyncRole] = useState<SyncRole>("viewer");
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("connecting");
  const fieldDisplayRef = useRef<HTMLDivElement>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const lineupRef = useRef(lineup);
  const applyingRemoteStateRef = useRef(false);
  const lastPublishedStateRef = useRef("");

  const activeAssignment = lineup.assignments[lineup.activeInning] ?? createEmptyAssignment();
  const rosterDirty = playersText !== lineup.players.join("\n");
  const battingOrderPlayers = getDisplayOrder(lineup.game.battingOrder);
  const currentBatter = getCurrentBatter(lineup.game);
  const onDeck = battingOrderPlayers[getNextBatterIndex(lineup.game.battingOrder, lineup.game.currentBatter)] ?? "";
  const benchPlayers = lineup.players.filter((player) => !new Set(Object.values(activeAssignment).filter(Boolean)).has(player));
  const canEdit = syncRole === "primary";

  useEffect(() => {
    lineupRef.current = lineup;
    window.localStorage.setItem(storageKey, JSON.stringify(lineup));

    if (applyingRemoteStateRef.current) {
      applyingRemoteStateRef.current = false;
      return;
    }

    if (!canEdit || socketRef.current?.readyState !== WebSocket.OPEN) {
      return;
    }

    const serializedState = JSON.stringify(lineup);

    if (serializedState === lastPublishedStateRef.current) {
      return;
    }

    lastPublishedStateRef.current = serializedState;
    socketRef.current.send(
      JSON.stringify({
        type: "state:update",
        roomId: syncConfig.roomId,
        state: lineup,
      }),
    );
  }, [canEdit, lineup, syncConfig.roomId]);

  useEffect(() => {
    const socket = new WebSocket(syncConfig.wsUrl);
    socketRef.current = socket;
    setSyncStatus("connecting");

    socket.addEventListener("open", () => {
      socket.send(
        JSON.stringify({
          type: "join",
          roomId: syncConfig.roomId,
          requestedRole: syncConfig.requestedRole,
          primaryKey: syncConfig.primaryKey,
        }),
      );
    });

    socket.addEventListener("message", (event) => {
      let message: ServerMessage;

      try {
        message = JSON.parse(event.data) as ServerMessage;
      } catch {
        return;
      }

      if (message.type === "room:joined") {
        setSyncRole(message.role);
        setSyncStatus("connected");

        if (message.state) {
          const nextLineup = normalizeLineup(message.state);
          applyingRemoteStateRef.current = true;
          lastPublishedStateRef.current = JSON.stringify(nextLineup);
          setLineup(nextLineup);
          setPlayersText(nextLineup.players.join("\n"));
          setRosterStatus("Saved");
          return;
        }

        if (message.role === "primary") {
          const currentLineup = lineupRef.current;
          lastPublishedStateRef.current = JSON.stringify(currentLineup);
          socket.send(
            JSON.stringify({
              type: "state:update",
              roomId: syncConfig.roomId,
              state: currentLineup,
            }),
          );
        }
        return;
      }

      if (message.type === "state:updated") {
        const nextLineup = normalizeLineup(message.state);
        applyingRemoteStateRef.current = true;
        lastPublishedStateRef.current = JSON.stringify(nextLineup);
        setLineup(nextLineup);
        setPlayersText(nextLineup.players.join("\n"));
        setRosterStatus("Saved");
        return;
      }

      if (message.type === "error") {
        console.warn(message.message);
      }
    });

    socket.addEventListener("close", () => {
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
      setSyncStatus("offline");
      setSyncRole("viewer");
    });

    socket.addEventListener("error", () => {
      setSyncStatus("offline");
    });

    return () => {
      socket.close();
    };
  }, [syncConfig.primaryKey, syncConfig.requestedRole, syncConfig.roomId, syncConfig.wsUrl]);

  useEffect(() => {
    function syncFullscreenState() {
      setIsFieldExpanded(document.fullscreenElement === fieldDisplayRef.current);
    }

    document.addEventListener("fullscreenchange", syncFullscreenState);
    return () => document.removeEventListener("fullscreenchange", syncFullscreenState);
  }, []);

  function updateLineup(next: Partial<LineupState>) {
    setLineup((current) => ({ ...current, ...next }));
  }

  function updateGame(next: Partial<GameState>) {
    setLineup((current) => ({
      ...current,
      game: { ...current.game, ...next },
    }));
  }

  function updateAssignment(positionId: PositionId, player: string) {
    setLineup((current) => {
      const assignments = current.assignments.map((assignment, inningIndex) =>
        inningIndex === current.activeInning ? { ...assignment, [positionId]: player } : assignment,
      );

      return { ...current, assignments };
    });
  }

  function savePlayers() {
    const players = parsePlayers(playersText);
    const nextStats = normalizeStats(players, lineup.playerStats);
    const nextBattingOrder = normalizeBattingOrder(players, lineup.game.battingOrder);
    const nextCurrentBatter = clampNumber(lineup.game.currentBatter, 0, Math.max(nextBattingOrder.length - 1, 0));
    const nextRunScorer = nextBattingOrder.includes(lineup.game.runScorer)
      ? lineup.game.runScorer
      : (nextBattingOrder[0] ?? "");

    setLineup((current) => ({
      ...current,
      players,
      assignments: current.assignments.map((assignment) =>
        Object.fromEntries(
          positions.map((position) => [
            position.id,
            players.includes(assignment[position.id]) ? assignment[position.id] : "",
          ]),
        ) as Assignment,
      ),
      game: {
        ...current.game,
        battingOrder: nextBattingOrder,
        currentBatter: nextCurrentBatter,
        runScorer: nextRunScorer,
      },
      playerStats: nextStats,
    }));
    setPlayersText(players.join("\n"));
    setRosterStatus("Saved");
  }

  function clearInning() {
    setLineup((current) => ({
      ...current,
      assignments: current.assignments.map((assignment, inningIndex) =>
        inningIndex === current.activeInning ? createEmptyAssignment() : assignment,
      ),
    }));
  }

  function changeInning(direction: number) {
    setLineup((current) => ({
      ...current,
      activeInning: (current.activeInning + direction + inningCount) % inningCount,
    }));
  }

  async function copyLineup() {
    const lines = [
      `${lineup.teamName} - Inning ${lineup.activeInning + 1}`,
      `Score: ${lineup.teamName} ${lineup.game.teamScore}, ${lineup.game.opponentName} ${lineup.game.opponentScore}`,
      `Batter: ${currentBatter || "None"}`,
      ...positions.map((position) => `${position.id}: ${activeAssignment[position.id] || "Open"}`),
    ];

    await navigator.clipboard.writeText(lines.join("\n"));
    setCopyLabel("Copied");
    window.setTimeout(() => setCopyLabel("Copy"), 1100);
  }

  async function toggleFieldFullscreen() {
    const fieldDisplay = fieldDisplayRef.current;

    if (!fieldDisplay) {
      return;
    }

    if (document.fullscreenElement === fieldDisplay) {
      await document.exitFullscreen();
      return;
    }

    if (fieldDisplay.requestFullscreen) {
      await fieldDisplay.requestFullscreen();
      return;
    }

    setIsFieldExpanded((current) => !current);
  }

  function advanceBatter() {
    setLineup((current) => ({
      ...current,
      game: {
        ...current.game,
        balls: 0,
        currentBatter: getNextBatterIndex(current.game.battingOrder, current.game.currentBatter),
        pendingRbi: 0,
        strikes: 0,
      },
    }));
  }

  function resetCount() {
    updateGame({ balls: 0, strikes: 0 });
  }

  function addBall() {
    setLineup((current) => ({
      ...current,
      game: {
        ...current.game,
        balls: Math.min(current.game.balls + 1, 3),
      },
    }));
  }

  function addStrike(isFoul?: boolean) {
    setLineup((current) => ({
      ...current,
      game: {
        ...current.game,
        strikes: isFoul && current.game.strikes >= 2 ? current.game.strikes : Math.min(current.game.strikes + 1, 2),
      },
    }));
  }

  function recordPlateAppearance(kind: "walk" | "single" | "double" | "triple" | "homeRun" | "out" | "strikeout") {
    setLineup((current) => {
      const batter = getCurrentBatter(current.game);

      if (!batter) {
        return current;
      }

      const priorStats = current.playerStats[batter] ?? createEmptyStats();
      const nextStats: PlayerStats = {
        ...priorStats,
        pa: priorStats.pa + 1,
        rbi: priorStats.rbi + current.game.pendingRbi,
      };

      if (kind === "walk") {
        nextStats.bb += 1;
      }

      if (kind === "single" || kind === "double" || kind === "triple" || kind === "homeRun") {
        nextStats.ab += 1;
        nextStats.h += 1;
      }

      if (kind === "out" || kind === "strikeout") {
        nextStats.ab += 1;
      }

      if (kind === "strikeout") {
        nextStats.so += 1;
      }

      if (kind === "homeRun") {
        nextStats.r += 1;
      }

      const outs = kind === "out" || kind === "strikeout" ? Math.min(current.game.outs + 1, 3) : current.game.outs;
      const teamScore = kind === "homeRun" ? current.game.teamScore + 1 : current.game.teamScore;

      return {
        ...current,
        playerStats: {
          ...current.playerStats,
          [batter]: nextStats,
        },
        game: {
          ...current.game,
          balls: 0,
          currentBatter: getNextBatterIndex(current.game.battingOrder, current.game.currentBatter),
          outs,
          pendingRbi: 0,
          strikes: 0,
          teamScore,
        },
      };
    });
  }

  function recordRunScored() {
    setLineup((current) => {
      const scorer = current.game.runScorer;

      if (!scorer) {
        return current;
      }

      return {
        ...current,
        playerStats: {
          ...current.playerStats,
          [scorer]: {
            ...(current.playerStats[scorer] ?? createEmptyStats()),
            r: (current.playerStats[scorer]?.r ?? 0) + 1,
          },
        },
        game: {
          ...current.game,
          teamScore: current.game.teamScore + 1,
        },
      };
    });
  }

  function setBattingSlot(slotIndex: number, player: string) {
    setLineup((current) => {
      const battingOrder = [...current.game.battingOrder];
      battingOrder[slotIndex] = player;
      const activeOrder = getDisplayOrder(battingOrder);
      const currentBatter = clampNumber(current.game.currentBatter, 0, Math.max(activeOrder.length - 1, 0));
      const runScorer = activeOrder.includes(current.game.runScorer) ? current.game.runScorer : (activeOrder[0] ?? "");

      return {
        ...current,
        game: {
          ...current.game,
          battingOrder,
          currentBatter,
          runScorer,
        },
      };
    });
  }

  const battingOrderSlots = Math.max(lineup.players.length, 9);
  const battingOrderRows = Array.from({ length: battingOrderSlots }, (_, index) => lineup.game.battingOrder[index] ?? "");
  const gameMeta = [lineup.teamName, lineup.gameDate ? formatDate(lineup.gameDate) : ""]
    .filter(Boolean)
    .join(" - ");

  return (
    <main className="app-shell">
      <section className="lineup-panel" aria-label="Lineup controls">
        <header className="panel-header">
          <div>
            <p className="eyebrow">Little League</p>
            <h1>Lineup Field</h1>
          </div>
          <button className="icon-button" type="button" title="Print lineup" onClick={() => window.print()}>
            P
          </button>
        </header>

        <div className={`sync-banner ${syncStatus}`}>
          <div>
            <span>{syncStatus === "connected" ? "Synced" : syncStatus === "connecting" ? "Connecting" : "Offline"}</span>
            <strong>{syncRole === "primary" ? "Primary" : "View Only"}</strong>
          </div>
          <p>{syncConfig.roomId}</p>
        </div>

        <fieldset className="editing-shell" disabled={!canEdit}>
        <div className="game-controls">
          <label>
            Team
            <input
              autoComplete="off"
              type="text"
              value={lineup.teamName}
              onChange={(event) => updateLineup({ teamName: event.target.value || "Team" })}
            />
          </label>
          <label>
            Date
            <input
              type="date"
              value={lineup.gameDate}
              onChange={(event) => updateLineup({ gameDate: event.target.value })}
            />
          </label>
        </div>

        <div className="players-block">
          <div className="section-heading">
            <h2>Players</h2>
            <div className="button-pair">
              <span className={`save-status${rosterDirty ? " dirty" : ""}`}>
                {rosterDirty ? "Unsaved" : rosterStatus}
              </span>
              <button className="primary-button" type="button" disabled={!rosterDirty} onClick={savePlayers}>
                Save Players
              </button>
            </div>
          </div>
          <textarea
            aria-label="Players list"
            spellCheck={false}
            value={playersText}
            onChange={(event) => {
              setPlayersText(event.target.value);
              setRosterStatus("Unsaved");
            }}
          />
        </div>

        <div className="innings-toolbar" aria-label="Innings">
          <button type="button" aria-label="Previous inning" onClick={() => changeInning(-1)}>
            &lt;
          </button>
          <div className="inning-tabs">
            {Array.from({ length: inningCount }, (_, inningIndex) => (
              <button
                aria-pressed={inningIndex === lineup.activeInning}
                key={inningIndex}
                type="button"
                onClick={() => updateLineup({ activeInning: inningIndex })}
              >
                {inningIndex + 1}
              </button>
            ))}
          </div>
          <button type="button" aria-label="Next inning" onClick={() => changeInning(1)}>
            &gt;
          </button>
        </div>

        <div className="assignment-card">
          <div className="section-heading">
            <h2>Inning {lineup.activeInning + 1} Assignments</h2>
            <button type="button" onClick={clearInning}>
              Clear
            </button>
          </div>
          <div className="position-inputs">
            {positions.map((position) => (
              <label className="position-row" key={position.id}>
                <span>{position.id}</span>
                <select
                  aria-label={position.label}
                  value={activeAssignment[position.id]}
                  onChange={(event) => updateAssignment(position.id, event.target.value)}
                >
                  <option value="">Unassigned</option>
                  {lineup.players.map((player) => (
                    <option key={player} value={player}>
                      {player}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>

        <section className="batting-card" aria-label="Batting order">
          <div className="section-heading">
            <h2>Batting Order</h2>
            <button type="button" onClick={() => updateGame({ battingOrder: [...lineup.players], currentBatter: 0, runScorer: lineup.players[0] ?? "" })}>
              Reset Order
            </button>
          </div>
          <div className="batting-list">
            {battingOrderRows.map((player, index) => (
              <div
                className={`batting-row${index === lineup.game.currentBatter ? " active" : ""}`}
                key={`${index}-${player}`}
              >
                <button type="button" className="order-index" onClick={() => updateGame({ currentBatter: index })}>
                  {index + 1}
                </button>
                <select value={player} onChange={(event) => setBattingSlot(index, event.target.value)}>
                  <option value="">Open Slot</option>
                  {lineup.players.map((rosterPlayer) => (
                    <option key={rosterPlayer} value={rosterPlayer}>
                      {rosterPlayer}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </section>

        <section className="scoreboard-card" aria-label="Live game tracker">
          <div className="section-heading">
            <h2>Game Tracker</h2>
            <button type="button" onClick={resetCount}>
              Reset Count
            </button>
          </div>

          <div className="score-strip">
            <div className="score-box">
              <label>
                Opponent
                <input
                  type="text"
                  value={lineup.game.opponentName}
                  onChange={(event) => updateGame({ opponentName: event.target.value || "Opponent" })}
                />
              </label>
              <div className="stepper">
                <button type="button" onClick={() => updateGame({ opponentScore: Math.max(lineup.game.opponentScore - 1, 0) })}>
                  -
                </button>
                <strong>{lineup.game.opponentScore}</strong>
                <button type="button" onClick={() => updateGame({ opponentScore: lineup.game.opponentScore + 1 })}>
                  +
                </button>
              </div>
            </div>

            <div className="score-box">
              <label>
                {lineup.teamName}
                <span className="score-caption">Our score</span>
              </label>
              <div className="stepper">
                <button type="button" onClick={() => updateGame({ teamScore: Math.max(lineup.game.teamScore - 1, 0) })}>
                  -
                </button>
                <strong>{lineup.game.teamScore}</strong>
                <button type="button" onClick={() => updateGame({ teamScore: lineup.game.teamScore + 1 })}>
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="count-grid">
            <div className="count-chip">
              <span>Balls</span>
              <strong>{lineup.game.balls}</strong>
              <button type="button" onClick={addBall}>
                Add Ball
              </button>
            </div>
            <div className="count-chip">
              <span>Strikes</span>
              <strong>{lineup.game.strikes}</strong>
              <div className="count-actions">
                <button type="button" onClick={() => addStrike(false)}>
                  Strike
                </button>
                <button type="button" onClick={() => addStrike(true)}>
                  Foul
                </button>
              </div>
            </div>
            <div className="count-chip">
              <span>Outs</span>
              <strong>{lineup.game.outs}</strong>
              <div className="count-actions">
                <button type="button" onClick={() => updateGame({ outs: Math.max(lineup.game.outs - 1, 0) })}>
                  -
                </button>
                <button type="button" onClick={() => updateGame({ outs: Math.min(lineup.game.outs + 1, 3) })}>
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="batter-status">
            <div className="batter-card live">
              <span>Now Batting</span>
              <strong>{currentBatter || "Set batting order"}</strong>
            </div>
            <div className="batter-card">
              <span>On Deck</span>
              <strong>{onDeck || "-"}</strong>
            </div>
          </div>

          <div className="plate-controls">
            <label>
              RBI On Play
              <select
                value={lineup.game.pendingRbi}
                onChange={(event) => updateGame({ pendingRbi: Number(event.target.value) })}
              >
                {[0, 1, 2, 3, 4].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={advanceBatter}>
              Next Batter
            </button>
          </div>

          <div className="event-grid">
            <button type="button" onClick={() => recordPlateAppearance("walk")}>
              Walk
            </button>
            <button type="button" onClick={() => recordPlateAppearance("single")}>
              Single
            </button>
            <button type="button" onClick={() => recordPlateAppearance("double")}>
              Double
            </button>
            <button type="button" onClick={() => recordPlateAppearance("triple")}>
              Triple
            </button>
            <button type="button" onClick={() => recordPlateAppearance("homeRun")}>
              Home Run
            </button>
            <button type="button" onClick={() => recordPlateAppearance("out")}>
              Out
            </button>
            <button type="button" onClick={() => recordPlateAppearance("strikeout")}>
              Strikeout
            </button>
          </div>

          <div className="run-credit">
            <label>
              Run Scored By
              <select
                value={lineup.game.runScorer}
                onChange={(event) => updateGame({ runScorer: event.target.value })}
              >
                {lineup.players.map((player) => (
                  <option key={player} value={player}>
                    {player}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={recordRunScored}>
              Add Run
            </button>
          </div>
        </section>
        </fieldset>
      </section>

      <section className="field-panel" aria-label="Baseball field view">
        <div className={`field-display${isFieldExpanded ? " is-expanded" : ""}`} ref={fieldDisplayRef}>
          <header className="field-header">
            <div>
              <p>{gameMeta}</p>
              <h2>Inning {lineup.activeInning + 1}</h2>
            </div>
            <div className="field-summary">
              <div className="summary-chip">
                <span>Score</span>
                <strong>
                  {lineup.teamName} {lineup.game.teamScore} - {lineup.game.opponentScore} {lineup.game.opponentName}
                </strong>
              </div>
              <div className="summary-chip">
                <span>Count</span>
                <strong>
                  {lineup.game.balls}-{lineup.game.strikes}, {lineup.game.outs} outs
                </strong>
              </div>
              <div className="summary-chip live">
                <span>Batter</span>
                <strong>{currentBatter || "Set order"}</strong>
              </div>
            </div>
            <div className="field-actions">
              <button type="button" onClick={copyLineup}>
                {copyLabel}
              </button>
              <button type="button" onClick={toggleFieldFullscreen}>
                {isFieldExpanded ? "Exit Fullscreen" : "Fullscreen"}
              </button>
            </div>
          </header>

          <div className="field-wrap">
            <div className="field" role="img" aria-label="Baseball diamond with player positions">
              <svg className="field-map" viewBox="0 0 1000 820" aria-hidden="true" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="grassGradient" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0" stopColor="#2f7d4e" />
                    <stop offset="1" stopColor="#185338" />
                  </linearGradient>
                  <pattern id="mowPattern" width="60" height="820" patternUnits="userSpaceOnUse">
                    <rect width="30" height="820" fill="rgba(255,255,255,0.045)" />
                    <rect x="30" width="30" height="820" fill="rgba(0,0,0,0.045)" />
                  </pattern>
                </defs>
                <rect width="1000" height="820" fill="url(#grassGradient)" />
                <rect width="1000" height="820" fill="url(#mowPattern)" />
                <path className="outfield-arc" d="M 190 690 Q 500 345 810 690" />
                <path className="warning-track" d="M 78 194 Q 500 -36 922 194" />
                <polygon className="foul-ground" points="500,720 178,640 500,318 822,640" />
                <polygon className="infield-dirt" points="500,690 270,560 500,330 730,560" />
                <polygon className="inner-grass" points="500,628 354,548 500,402 646,548" />
                <polyline className="base-line" points="500,690 270,560 500,330 730,560 500,690" />
                <line className="foul-line" x1="500" x2="118" y1="690" y2="560" />
                <line className="foul-line" x1="500" x2="882" y1="690" y2="560" />
                <circle className="mound" cx="500" cy="560" r="34" />
                <rect className="base-shape home-plate" x="489" y="677" width="22" height="22" />
                <rect className="base-shape" x="259" y="549" width="22" height="22" />
                <rect className="base-shape" x="489" y="319" width="22" height="22" />
                <rect className="base-shape" x="719" y="549" width="22" height="22" />
                <path className="plate-circle" d="M 390 702 Q 500 617 610 702" />
              </svg>
              {positions.map((position) => {
                const player = activeAssignment[position.id];

                return (
                  <div
                    className={`marker${player ? "" : " empty"}${player === currentBatter ? " current-batter" : ""}`}
                    key={position.id}
                    style={{ left: `${position.x}%`, top: `${position.y}%` }}
                  >
                    <strong>{position.id}</strong>
                    <span>{player || "Open"}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <section className="bench-panel" aria-label="Bench players">
          <h2>Bench</h2>
          <div className="bench-list">
            {(benchPlayers.length ? benchPlayers : ["No bench players"]).map((player) => (
              <span className="bench-chip" key={player}>
                {player}
              </span>
            ))}
          </div>
        </section>

        <section className="stats-panel" aria-label="Player stats">
          <div className="section-heading">
            <h2>Player Stats</h2>
            <span className="stats-caption">PA AB H R RBI BB SO</span>
          </div>
          <div className="stats-table">
            <div className="stats-row stats-head">
              <span>Player</span>
              <span>PA</span>
              <span>AB</span>
              <span>H</span>
              <span>R</span>
              <span>RBI</span>
              <span>BB</span>
              <span>SO</span>
            </div>
            {lineup.players.map((player) => {
              const stats = lineup.playerStats[player] ?? createEmptyStats();

              return (
                <div className={`stats-row${player === currentBatter ? " active" : ""}`} key={player}>
                  <span>{player}</span>
                  <span>{stats.pa}</span>
                  <span>{stats.ab}</span>
                  <span>{stats.h}</span>
                  <span>{stats.r}</span>
                  <span>{stats.rbi}</span>
                  <span>{stats.bb}</span>
                  <span>{stats.so}</span>
                </div>
              );
            })}
          </div>
        </section>
      </section>
    </main>
  );
}
