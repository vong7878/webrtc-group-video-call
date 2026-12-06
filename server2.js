const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const users = {}; // { [socket.id]: username }

io.on('connection', (socket) => {
  console.log('ຜູ້ໃຊ້ເຊື່ອມຕໍ່ແລ້ວ:', socket.id);

  socket.on('join-room', ({ roomId, username }) => {
    const cleanName = (username && username.trim()) || `ຜູ້ໃຊ້ ${socket.id.slice(0, 5)}`;
    users[socket.id] = cleanName;
    socket.data.roomId = roomId;

    socket.join(roomId);

    const roomSockets = io.sockets.adapter.rooms.get(roomId);
    const otherUsers = roomSockets
      ? Array.from(roomSockets)
          .filter((id) => id !== socket.id)
          .map((id) => ({ id, username: users[id] || id }))
      : [];

    socket.emit('all-users', otherUsers);

    socket.on('offer', (payload) => {
      io.to(payload.targetId).emit('offer', {
        sdp: payload.sdp,
        senderId: socket.id,
        senderName: users[socket.id] || socket.id
      });
    });

    socket.on('answer', (payload) => {
      io.to(payload.targetId).emit('answer', {
        sdp: payload.sdp,
        senderId: socket.id
      });
    });

    socket.on('ice-candidate', (payload) => {
      io.to(payload.targetId).emit('ice-candidate', {
        candidate: payload.candidate,
        senderId: socket.id
      });
    });

    socket.on('chat-message', ({ roomId: targetRoom, message, senderName }) => {
      const rId = targetRoom || socket.data.roomId;
      if (!rId || !message || !message.trim()) return;

      if (senderName && senderName.trim()) {
        users[socket.id] = senderName.trim();
      }

      io.to(rId).emit('chat-message', {
        senderId: socket.id,
        senderName: users[socket.id] || `ຜູ້ໃຊ້ ${socket.id.slice(0, 5)}`,
        message: message.trim(),
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      });
    });

    socket.on('disconnect', () => {
      console.log('ຜູ້ໃຊ້ອອກຈາກລະບົບ:', socket.id);
      const leftRoom = socket.data.roomId;
      delete users[socket.id];
      if (leftRoom) {
        socket.to(leftRoom).emit('user-disconnected', socket.id);
      }
    });
  });
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`Server ກຳລັງເຮັດວຽກຢູ່ http://localhost:${PORT}`);
});
