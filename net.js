/* Browser WebSocket Client for HOTBOX 4-Player Online Rooms */
window.NET = (() => {
  let ws = null;
  let connected = false;
  let roomCode = null;
  let mySlot = 0;
  let isHost = false;
  let pingMs = 0;
  let pingTimer = null;
  let handlers = {};

  function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  function ensureConnect(onReady) {
    if (location.protocol === 'file:') {
      if (handlers.error) handlers.error('当前是本地双击打开文件，请先运行 node server.js 并访问 http://127.0.0.1:4173 才能网页联机。');
      return;
    }
    if (ws && connected) { if (onReady) onReady(); return; }
    if (ws && ws.readyState === WebSocket.CONNECTING) {
      ws.addEventListener('open', () => onReady && onReady(), { once: true });
      return;
    }
    ws = new WebSocket(wsUrl());
    ws.onopen = () => {
      connected = true;
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (connected) send({ type: 'ping', t: performance.now() });
      }, 2500);
      if (onReady) onReady();
    };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (msg.type === 'pong') {
        pingMs = Math.round(performance.now() - msg.t);
        if (handlers.ping) handlers.ping(pingMs);
        return;
      }
      if (msg.type === 'joined') {
        roomCode = msg.code;
        mySlot = msg.slot;
        isHost = !!msg.isHost;
      }
      if (msg.type === 'room') {
        roomCode = msg.code;
        isHost = mySlot === msg.hostSlot;
      }
      if (msg.type === 'left') {
        roomCode = null; mySlot = 0; isHost = false;
      }
      if (handlers[msg.type]) handlers[msg.type](msg);
    };
    ws.onclose = () => {
      connected = false;
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      if (handlers.close) handlers.close();
    };
    ws.onerror = () => {
      if (handlers.error) handlers.error('无法连接联机服务器，请确认 node server.js 正在运行。');
    };
  }

  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  return {
    on(evt, fn) { handlers[evt] = fn; },
    get connected() { return connected; },
    get roomCode() { return roomCode; },
    get slot() { return mySlot; },
    get isHost() { return isHost; },
    get ping() { return pingMs; },
    get inRoom() { return !!roomCode; },
    createRoom(name, map, ff) {
      ensureConnect(() => send({ type: 'create', name, map, ff }));
    },
    joinRoom(code, name) {
      ensureConnect(() => send({ type: 'join', code, name }));
    },
    leaveRoom() {
      if (connected) send({ type: 'leave' });
      roomCode = null; mySlot = 0; isHost = false;
    },
    updateCfg(map, ff) { send({ type: 'cfg', map, ff }); },
    startMatch() { send({ type: 'start' }); },
    backLobby() { send({ type: 'back_lobby' }); },
    sendInput(d) { send({ type: 'input', d }); },
    sendState(d) { send({ type: 'state', d }); },
    sendVote(idx) { send({ type: 'vote', idx }); },
    sendTermOpen(choices, heat) { send({ type: 'term_open', choices, heat }); },
    sendTermClose(msg, waveIdx, mods) { send({ type: 'term_close', msg, waveIdx, mods }); },
    sendRunEnd(d) { send({ type: 'run_end', d }); },
    inviteUrl() {
      if (!roomCode) return '';
      const u = new URL(location.href);
      u.searchParams.set('room', roomCode);
      return u.toString();
    },
  };
})();
