import { createServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";

type ClientRole = "primary" | "viewer";

type ClientMessage =
  | {
      type: "join";
      roomId: string;
      requestedRole?: ClientRole;
      primaryKey?: string;
    }
  | {
      type: "state:update";
      roomId: string;
      state: unknown;
    };

type ServerMessage =
  | {
      type: "room:joined";
      roomId: string;
      role: ClientRole;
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

type RoomState = {
  state: unknown | null;
  clients: Set<WebSocket>;
};

type ClientMeta = {
  role: ClientRole;
  roomId: string;
};

const port = Number(process.env.PORT || 8787);
const primaryKey = process.env.BROADCAST_PRIMARY_KEY || "";
const rooms = new Map<string, RoomState>();
const clients = new Map<WebSocket, ClientMeta>();

const server = createServer((request, response) => {
  if (request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
    return;
  }

  response.writeHead(404);
  response.end();
});

const wss = new WebSocketServer({ server });

function getRoom(roomId: string): RoomState {
  const existing = rooms.get(roomId);

  if (existing) {
    return existing;
  }

  const room = { clients: new Set<WebSocket>(), state: null };
  rooms.set(roomId, room);
  return room;
}

function send(socket: WebSocket, message: ServerMessage) {
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function broadcast(roomId: string, message: ServerMessage, except?: WebSocket) {
  const room = rooms.get(roomId);

  if (!room) {
    return;
  }

  for (const client of room.clients) {
    if (client !== except) {
      send(client, message);
    }
  }
}

function resolveRole(requestedRole: ClientRole | undefined, providedKey: string | undefined): ClientRole {
  if (requestedRole !== "primary") {
    return "viewer";
  }

  if (!primaryKey || providedKey === primaryKey) {
    return "primary";
  }

  return "viewer";
}

function parseMessage(raw: WebSocket.RawData): ClientMessage | null {
  try {
    const parsed = JSON.parse(raw.toString()) as ClientMessage;
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

wss.on("connection", (socket) => {
  socket.on("message", (raw) => {
    const message = parseMessage(raw);

    if (!message) {
      send(socket, { type: "error", message: "Invalid message." });
      return;
    }

    if (message.type === "join") {
      const roomId = message.roomId.trim();

      if (!roomId) {
        send(socket, { type: "error", message: "Missing room id." });
        return;
      }

      const existingMeta = clients.get(socket);

      if (existingMeta) {
        rooms.get(existingMeta.roomId)?.clients.delete(socket);
      }

      const role = resolveRole(message.requestedRole, message.primaryKey);
      const room = getRoom(roomId);
      room.clients.add(socket);
      clients.set(socket, { role, roomId });
      send(socket, { type: "room:joined", roomId, role, state: room.state });
      return;
    }

    if (message.type === "state:update") {
      const meta = clients.get(socket);

      if (!meta || meta.roomId !== message.roomId) {
        send(socket, { type: "error", message: "Join the room before sending updates." });
        return;
      }

      if (meta.role !== "primary") {
        send(socket, { type: "error", message: "Only primary clients can update this game." });
        return;
      }

      const room = getRoom(meta.roomId);
      room.state = message.state;
      broadcast(meta.roomId, { type: "state:updated", roomId: meta.roomId, state: message.state }, socket);
    }
  });

  socket.on("close", () => {
    const meta = clients.get(socket);

    if (!meta) {
      return;
    }

    const room = rooms.get(meta.roomId);
    room?.clients.delete(socket);
    clients.delete(socket);

    if (room && room.clients.size === 0 && room.state === null) {
      rooms.delete(meta.roomId);
    }
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Baseball Pen sync server listening on ws://0.0.0.0:${port}`);
});
