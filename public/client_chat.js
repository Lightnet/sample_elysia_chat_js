// public/client_chat.js
import van from "https://cdn.jsdelivr.net/gh/vanjs-org/van/public/van-1.5.2.min.js";
const { div, h2, hr, input, button, span, strong, header } = van.tags;

// ────── Reactive state ──────
const username = van.state("");
const room = van.state("lobby");
const rooms = van.state([]);           // [{name, online}]
const messages = van.state([]);
const typing = van.state("");
const online = van.state(0);
const connected = van.state(false);
const typingTimeout = van.state(null); 

// ────── WebSocket ──────
let ws = null;

function connect(targetRoom = room.val) {
  if (ws) ws.close();
  console.log('init chat...');
  const url = `ws://127.0.0.1:3000/ws?username=${encodeURIComponent(username.val)}&room=${encodeURIComponent(targetRoom)}`;
  ws = new WebSocket(url);

  ws.onopen = () => {
    connected.val = true;
    // Request room list only when in lobby
    if (targetRoom === "lobby") {
      setTimeout(() => send({ type: "request-room-list" }), 100);
    }
  };

  ws.onmessage = (e) => {
    const data = JSON.parse(e.data);

    if (data.type === "room-list") {
      rooms.val = data.rooms || [];
    }

    if (data.type === "chat") {
      messages.val = [...messages.val, data];
      scrollToBottom();
    }

    if (data.type === "join" || data.type === "leave") {
      online.val = data.online;
      if (data.username !== username.val) {
        const action = data.type === "join" ? "joined" : "left";
        messages.val = [...messages.val, {
          username: "System",
          message: `${data.username} ${action} the room`,
          system: true
        }];
      }
    }

    if (data.type === "typing" && data.username !== username.val) {
      typing.val = `${data.username} is typing...`;
      
      // Clear any previous timeout
      if (typingTimeout.val) clearTimeout(typingTimeout.val);

      // Set new timeout to clear the message
      typingTimeout.val = setTimeout(() => {
        typing.val = "";
        typingTimeout.val = null;
      }, 1500);
    }
  };

  ws.onclose = () => {
    connected.val = false;
    // Auto-reconnect after 2s
    setTimeout(() => {
      //loop error spam reconnect
      // if (username.val && room.val) connect(room.val);
    }, 2000);
  };

  ws.onerror = (err) => {
    console.error("WebSocket error:", err);
  };
}

function send(obj) {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function scrollToBottom() {
  requestAnimationFrame(() => {
    const el = document.getElementById("messages");
    if (el) el.scrollTop = el.scrollHeight;
  });
}

// ────── Components ──────
const RoomItem = ({ name, online: count }) =>
  div({
    class: () => `room ${room.val === name ? "active" : ""}`,
    onclick: () => {
      if (room.val === name) return; // Prevent double-join

      room.val = name;
      history.pushState({}, "", `/?room=${encodeURIComponent(name)}`);
    }
  },
    `#${name} `,
    span({ class: "online" }, `${count} online`)
  );

const MessageItem = ({ username: author, message: text, system }) =>
  div({
    class: `message ${author === username.val ? "self" : ""} ${system ? "system" : ""}`
  },
    system ? text : [strong(`${author}: `), text]
  );

const Lobby = () => div({ class: "container" }, [
  div({ class: "sidebar" }, [
    h2("Chat Rooms"),
    div({ class: "room-list" }, rooms.val.map(RoomItem)),
    hr(),
    input({ id: "newRoom", type: "text", placeholder: "New room name" }),
    button({
      onclick: () => {
        const name = document.getElementById("newRoom").value.trim();
        if (name && !rooms.val.some(r => r.name === name)) {
          send({ type: "create-room", name });
          document.getElementById("newRoom").value = "";
        }
      }
    }, "Create Room")
  ]),
  div({ class: "main" }, [
    header(`Welcome, ${username.val}!`),
    div({ style: "padding:60px;text-align:center;color:#666" },
      h2("Select or create a room to start chatting")
    )
  ])
]);

const ChatRoom = () => {
  const msgInput = input({
    type: "text",
    placeholder: "Type a message...",
    autocomplete: "off",
    onkeydown: (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    },
    oninput: () => send({ type: "typing" })
  });

  const sendMessage = () => {
    const text = msgInput.value.trim();
    if (text && connected.val) {
      send({ type: "chat", message: text });
      msgInput.value = "";
    }
  };

  return div({ class: "container" }, [
    div({ class: "sidebar" }, [
      button({
        onclick: () => {
          room.val = "lobby";
          history.pushState({}, "", "/");
        }
      }, "Back to Lobby"),
      h2("Rooms"),
      div({ class: "room-list" }, rooms.val.map(RoomItem))
    ]),
    div({ class: "main" }, [
      header(`#${room.val} `, span({ class: "online" }, () => `${online.val} online`)),
      div({ id: "messages", class: "messages" }, messages.val.map(MessageItem)),
      div({ class: "typing" }, () => typing.val),
      div({ class: "input-area" }, [
        msgInput,
        button({ onclick: sendMessage }, "Send")
      ])
    ])
  ]);
};

// ────── Main App (no more full re-render on connect/disconnect) ──────
const App = () => {
  // Only re-render content when room changes (not on connected!)
  const content = van.derive(() => room.val === "lobby" ? Lobby() : ChatRoom());

  // Small overlay for connection status
  const overlay = van.derive(() => {
    if (!connected.val) {
      return div({ class: "overlay" }, "Reconnecting...");
    }
    return null;
  });

  return div(
    content,
    overlay
  );
};

// ────── Init ──────
const urlParams = new URLSearchParams(location.search);
let initialUsername = urlParams.get("username")?.trim();
const initialRoom = urlParams.get("room")?.trim() || "lobby";

if (!initialUsername) {
  initialUsername = prompt("Enter your name:")?.trim() || "Guest";
  const newUrl = new URL(location);
  newUrl.searchParams.set("username", initialUsername);
  newUrl.searchParams.set("room", initialRoom);
  location.replace(newUrl.toString());
  connect(initialRoom);
} else {
  username.val = initialUsername;
  room.val = initialRoom;

  // Update URL whenever room changes
  van.derive(() => {
    room.val; // subscribe
    const url = new URL(location);
    url.searchParams.set("username", username.val);
    url.searchParams.set("room", room.val);
    history.replaceState({}, "", url);
  });

  // Single source of truth: connect whenever username + room changes
  van.derive(() => {
    if (username.val && room.val) {
      console.log("assign?");
      if (ws) ws.close();
      connect(room.val);
    }
  });
  // if(room.val){
  //   connect(room.val);
  // }
  // Mount app
  van.add(document.getElementById("app") || document.body, App());
}