'use strict';

const express    = require('express');
const session    = require('express-session');
const cookieParser = require('cookie-parser');
const path       = require('path');
const http       = require('http');
const { Server } = require('socket.io');

const authRoutes     = require('./routes/auth');
const employeeRoutes = require('./routes/employee');
const ownerRoutes    = require('./routes/owner');
const chatRoutes     = require('./routes/chat');
const eventsRoutes   = require('./routes/events');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser());

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'ggui-portal-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false, maxAge: 1000 * 60 * 60 * 8 }
});
app.use(sessionMiddleware);

// Share session with Socket.io
io.use((socket, next) => sessionMiddleware(socket.request, {}, next));

app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  next();
});

// ── Presence ───────────────────────────────────────────────
const onlineUsers = new Map(); // username -> { role, socketId, connectedAt }

function getOnlineList() {
  return Array.from(onlineUsers.entries()).map(([username, d]) => ({
    username, role: d.role, connectedAt: d.connectedAt
  }));
}

// ── Chat history (last 100) ────────────────────────────────
const chatHistory = [];
function addChatMessage(msg) {
  chatHistory.push(msg);
  if (chatHistory.length > 100) chatHistory.shift();
}

// Expose to routes
app.locals.io            = io;
app.locals.onlineUsers   = onlineUsers;
app.locals.getOnlineList = getOnlineList;
app.locals.chatHistory   = chatHistory;

// ── Socket.io ──────────────────────────────────────────────
io.on('connection', (socket) => {
  const user = socket.request.session && socket.request.session.user;
  if (!user) return socket.disconnect(true);

  const { username, role } = user;

  onlineUsers.set(username, { role, socketId: socket.id, connectedAt: new Date().toISOString() });
  io.emit('presence:update', getOnlineList());
  socket.emit('chat:history', chatHistory);

  socket.on('chat:message', (data) => {
    if (!data || typeof data.text !== 'string') return;
    const text = data.text.trim().substring(0, 1000);
    if (!text) return;
    const msg = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2),
      username, role, text,
      createdAt: new Date().toISOString()
    };
    addChatMessage(msg);
    io.emit('chat:message', msg);
  });

  socket.on('disconnect', () => {
    const entry = onlineUsers.get(username);
    if (entry && entry.socketId === socket.id) onlineUsers.delete(username);
    io.emit('presence:update', getOnlineList());
  });
});

// Routes
app.use('/', authRoutes);
app.use('/employee', employeeRoutes);
app.use('/owner', ownerRoutes);
app.use('/chat', chatRoutes);
app.use('/events', eventsRoutes);

app.get('/', (req, res) => {
  if (!req.session.user) return res.redirect('/login');
  if (req.session.user.role === 'owner') return res.redirect('/owner/dashboard');
  return res.redirect('/employee/suggest-website');
});

app.use((req, res) => res.status(404).render('404', { title: '404 — Page Not Found' }));
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).render('error', { title: 'Server Error', message: 'Something went wrong.' });
});

server.listen(PORT, () => console.log(`G.GUI Dev Portal running on port ${PORT}`));
