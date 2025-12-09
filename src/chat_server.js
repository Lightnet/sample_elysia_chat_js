// src/index.js
import { Elysia, t } from "elysia";
import { html } from "@elysiajs/html";
import { staticPlugin } from "@elysiajs/static";

console.log("init server...");

const app = new Elysia()
  .use(html())
  .use(staticPlugin({
    assets: 'public',
    prefix: '',
    alwaysStatic: false, //
    maxAge: 0,
  }))
  // Global shared state
  .state({
    rooms: new Map(),                    // roomName → Set<WebSocket>
    usernames: new Map(),                // WebSocket → username
    roomNames: new Set(["general", "random", "gaming","test", "lobby"]), // lobby always exists
  })
  .ws("/ws", {
    query: t.Object({
      username: t.String({ minLength: 1, maxLength: 20 }),
      room: t.Optional(t.String()),
      // username: t.String(),
      // room: t.String(),
    }),

    open(ws) {
      console.log("open...");
      const store = ws.data.store;
      const username = ws.data.query.username.trim() || "Anonymous";
      const room = (ws.data.query.room || "lobby").toLowerCase();
      console.log("User:", username, "→ Room:", room);



      // Save username
      store.usernames.set(ws.raw, username);
      ws.data.room = room;   // ← THIS IS CRUCIAL

      // Join room (except lobby is virtual)
      if (room !== "lobby") {
        console.log("lobby");
        if (!store.roomNames.has(room)) {
          console.log("Room does not exist")
          ws.send({ type: "error", message: "Room does not exist" });
          ws.close();
          return;
        }

        let clients = store.rooms.get(room);
        if (!clients) {
          clients = new Set();
          store.rooms.set(room, clients);
        }
        clients.add(ws.raw);
      }

      // Send updated room list to ALL lobby users (including self if in lobby)
      broadcastRoomList(store);

      // Notify room members (skip for lobby)
      if (room !== "lobby") {
        broadcastToRoom(store, room, {
          type: "join",
          username,
          online: getOnlineCount(store, room),
        });
      }
    },

    message(ws, message) {
      let data;
      try {
        data = typeof message === "string" ? JSON.parse(message) : message;
      } catch {
        return;
      }

      const store = ws.data.store;
      const username = store.usernames.get(ws.raw) || "Anonymous";
      const room = (ws.data.query.room || "lobby").toLowerCase();

      if (data.type === "chat" && data.message?.trim()) {
        if (room === "lobby") return; // no chat in lobby
        broadcastToRoom(store, room, {
          type: "chat",
          username,
          message: data.message.trim(),
          timestamp: new Date().toISOString(),
        });
      }

      if (data.type === "typing" && room !== "lobby") {
        broadcastToRoom(store, room, { type: "typing", username }, ws.raw);
      }

      if (data.type === "create-room" && data.name?.trim()) {
        const name = data.name.trim().toLowerCase();
        if (store.roomNames.has(name)) {
          ws.send({ type: "error", message: "Room already exists" });
        } else if (name === "lobby" || name.length < 2 || name.length > 20) {
          ws.send({ type: "error", message: "Invalid room name" });
        } else {
          store.roomNames.add(name);
          broadcastRoomList(store);
        }
      }
    },

    close(ws) {
      const store = ws.data.store;
      const username = store.usernames.get(ws.raw) || "Someone";
      const room = (ws.data.query.room || "lobby").toLowerCase();

      store.usernames.delete(ws.raw);

      if (room !== "lobby") {
        const clients = store.rooms.get(room);
        if (clients) {
          clients.delete(ws.raw);
          if (clients.size === 0) store.rooms.delete(room);
        }
        broadcastToRoom(store, room, {
          type: "leave",
          username,
          online: getOnlineCount(store, room),
        });
      }

      // Update room list for lobby users
      broadcastRoomList(store);
    },
  })

  .get("/", () => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Bun + Elysia Chat</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <div id="app"></div>
  <script type="module" src="/client_chat.js"></script>
</body>
</html>
  `)

  .listen(3000);

console.log(`Chat server running → http://127.0.0.1:${app.server?.port}`);

// ─── Helpers ─────────────────────────────────────────────────────────────

function getOnlineCount(store, room) {
  return store.rooms.get(room)?.size || 0;
}

function getRoomList(store) {
  return Array.from(store.roomNames)
    .filter(name => name !== "lobby") // hide lobby from list
    .map(name => ({
      name,
      online: getOnlineCount(store, name),
    }))
    .sort((a, b) => b.online - a.online || a.name.localeCompare(b.name));
}

function broadcastRoomList(store) {
  const payload = JSON.stringify({
    type: "room-list",
    rooms: getRoomList(store),
  });

  // Send ONLY to users currently in lobby
  for (const [clientWs, username] of store.usernames) {
    // CORRECT: read from ws.data.room, not clientWs.data.query.room
    const currentRoom = clientWs.data?.room || "lobby";

    if (currentRoom === "lobby" && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(payload);
    }
  }
}

function broadcastToRoom(store, room, message, excludeWs = null) {
  const payload = JSON.stringify(message);
  const clients = store.rooms.get(room);
  if (!clients) return;

  for (const client of clients) {
    if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}