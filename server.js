const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const users = {};       // { [socket.id]: { username, userCode, roomId } }
const validRooms = new Set(); // ເກັບສະເພາະລະຫັດຫ້ອງທີ່ຖືກກົດ "ສ້າງຫ້ອງ" ແລ້ວ

function generateUniqueUserCode() {
  let code;
  do {
    code = 'USR-' + crypto.randomBytes(3).toString('hex').toUpperCase();
  } while (Object.values(users).some((u) => u.userCode === code));
  return code;
}

function generateRoomCode() {
  return 'RM-' + crypto.randomBytes(3).toString('hex').toUpperCase();
}

io.on('connection', (socket) => {
  const userCode = generateUniqueUserCode();
  users[socket.id] = {
    username: `ຜູ້ໃຊ້ ${socket.id.slice(0, 5)}`,
    userCode,
    roomId: null
  };

  socket.emit('init-user', { userCode });

  // 1. ກົດສ້າງຫ້ອງ -> ສ້າງລະຫັດຫ້ອງໃໝ່ ແລະ ບັນທຶກໄວ້ໃນ validRooms
  socket.on('create-room', ({ username }, callback) => {
    const cleanName = (username && username.trim()) || users[socket.id].username;
    users[socket.id].username = cleanName;

    let roomId;
    do {
      roomId = generateRoomCode();
    } while (validRooms.has(roomId));

    validRooms.add(roomId);

    if (typeof callback === 'function') {
      callback({ ok: true, roomId });
    }
  });

  // 2. ໃສ່ລະຫັດຫ້ອງແລ້ວກົດເຂົ້າຫ້ອງ -> ກວດວ່າມີລະຫັດຫ້ອງນີ້ແທ້ບໍ່
  socket.on('join-room', ({ roomId, username }, callback) => {
    const cleanRoom = (roomId || '').trim().toUpperCase();
    const cleanName = (username && username.trim()) || users[socket.id].username;

    if (!cleanRoom) {
      if (typeof callback === 'function') {
        callback({ ok: false, error: 'ກະລຸນາໃສ່ລະຫັດຫ້ອງກ່ອນ' });
      }
      return;
    }

    if (!validRooms.has(cleanRoom)) {
      if (typeof callback === 'function') {
        callback({
          ok: false,
          error: 'ບໍ່ພົບລະຫັດຫ້ອງນີ້! ກະລຸນາກວດສອບລະຫັດຈາກຜູ້ສ້າງຫ້ອງອີກຄັ້ງ'
        });
      }
      return;
    }

    // ອອກຈາກຫ້ອງເກົ່າກ່ອນ (ຖ້າມີ)
    const prevRoom = users[socket.id].roomId;
    if (prevRoom && prevRoom !== cleanRoom) {
      socket.leave(prevRoom);
      socket.to(prevRoom).emit('user-disconnected', socket.id);
    }

    users[socket.id].username = cleanName;
    users[socket.id].roomId = cleanRoom;
    socket.data.roomId = cleanRoom;

    socket.join(cleanRoom);

    const roomSockets = io.sockets.adapter.rooms.get(cleanRoom);
    const otherUsers = roomSockets
      ? Array.from(roomSockets)
          .filter((id) => id !== socket.id)
          .map((id) => ({
            id,
            username: users[id]?.username || `ຜູ້ໃຊ້ ${id.slice(0, 5)}`
          }))
      : [];

    // ແຈ້ງຄົນໃນຫ້ອງວ່າມີຄົນໃໝ່ເຂົ້າມາ (ເພື່ອໃຫ້ເລີ່ມເຊື່ອມຕໍ່ WebRTC ກັນ)
    socket.to(cleanRoom).emit('user-joined', {
      id: socket.id,
      username: cleanName
    });

    socket.emit('all-users', otherUsers);

    if (typeof callback === 'function') {
      callback({ ok: true, roomId: cleanRoom });
    }
  });

  socket.on('leave-room', () => {
    const currentRoom = users[socket.id]?.roomId;
    if (!currentRoom) return;

    socket.leave(currentRoom);
    socket.to(currentRoom).emit('user-disconnected', socket.id);
    users[socket.id].roomId = null;
    socket.data.roomId = null;

    // ຖ້າບໍ່ມີໃຜເຫຼືອໃນຫ້ອງແລ້ວ ໃຫ້ລຶບລະຫັດຫ້ອງນັ້ນອອກ
    const roomSockets = io.sockets.adapter.rooms.get(currentRoom);
    if (!roomSockets || roomSockets.size === 0) {
      validRooms.delete(currentRoom);
    }
  });

  socket.on('offer', (payload) => {
    io.to(payload.targetId).emit('offer', {
      sdp: payload.sdp,
      senderId: socket.id,
      senderName: users[socket.id]?.username || socket.id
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
    const rId = targetRoom || users[socket.id]?.roomId;
    if (!rId || !message || !message.trim()) return;

    if (senderName && senderName.trim() && users[socket.id]) {
      users[socket.id].username = senderName.trim();
    }

    io.to(rId).emit('chat-message', {
      senderId: socket.id,
      senderName: users[socket.id]?.username || `ຜູ້ໃຊ້ ${socket.id.slice(0, 5)}`,
      message: message.trim(),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    });
  });

  socket.on('disconnect', () => {
    const leftRoom = users[socket.id]?.roomId;
    delete users[socket.id];

    if (leftRoom) {
      socket.to(leftRoom).emit('user-disconnected', socket.id);
      const roomSockets = io.sockets.adapter.rooms.get(leftRoom);
      if (!roomSockets || roomSockets.size === 0) {
        validRooms.delete(leftRoom);
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server ກຳລັງເຮັດວຽກຢູ່ http://localhost:${PORT}`);
});
