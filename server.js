const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, "db.json");

app.use(cors());
app.use(express.json());

function readDB() {
  const raw = fs.readFileSync(DB_PATH, "utf8");
  return JSON.parse(raw);
}

function writeDB(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), "utf8");
}

function requireAdmin(req, res, next) {
  const rol = (req.headers["x-user-role"] || "").toLowerCase();
  if (rol !== "admin") {
    return res.status(403).json({ error: "Acceso denegado: se requieren permisos de administrador." });
  }
  next();
}

function addLog(db, equipo, accion, tecnico, resultado) {
  const folio = "REP-" + (101 + db.bitacora.length);
  const fecha = new Date().toISOString().slice(0, 16).replace("T", " ");
  db.bitacora.unshift({
    folio,
    fecha,
    equipo,
    accion,
    tecnico: tecnico || "Sistema CCR",
    resultado
  });
}

// Login
app.post("/api/auth/login", (req, res) => {
  const { email, pass } = req.body;
  const db = readDB();
  const user = db.users.find(
    (u) => u.email.toLowerCase() === (email || "").trim().toLowerCase() && u.pass === pass
  );

  if (!user) {
    return res.status(401).json({ error: "Correo o contraseña incorrectos." });
  }

  res.json({
    id: user.id,
    nombre: user.nombre,
    email: user.email,
    rol: user.rol,
    acceptedLegal: Boolean(user.acceptedLegal),
    acceptedLegalAt: user.acceptedLegalAt || null
  });
});

// Registro (siempre crea rol "user" por seguridad y registra aceptación única de Términos y Privacidad)
app.post("/api/auth/register", (req, res) => {
  const { nombre, email, pass, acceptedLegal } = req.body;
  if (!nombre || !email || !pass) {
    return res.status(400).json({ error: "Todos los campos son obligatorios." });
  }

  if (!acceptedLegal) {
    return res.status(400).json({
      error: "Debes aceptar los Términos y Condiciones y la Política de Privacidad para registrarte."
    });
  }

  const db = readDB();
  const exists = db.users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  if (exists) {
    return res.status(409).json({ error: "Ese correo ya está registrado." });
  }

  const acceptedAt = new Date().toISOString();
  const newUser = {
    id: "USR-" + String(db.users.length + 1).padStart(3, "0"),
    nombre: nombre.trim(),
    email: email.trim().toLowerCase(),
    pass,
    rol: "user",
    acceptedLegal: true,
    acceptedLegalAt: acceptedAt
  };

  db.users.push(newUser);
  writeDB(db);

  res.status(201).json({
    id: newUser.id,
    nombre: newUser.nombre,
    email: newUser.email,
    rol: newUser.rol,
    acceptedLegal: newUser.acceptedLegal,
    acceptedLegalAt: newUser.acceptedLegalAt
  });
});

// Obtener estado completo del sistema (respeta restricción de rol)
app.get("/api/state", (req, res) => {
  res.sendFile(path.join(__dirname, "INDEX.html"));
  const db = readDB();
  const rol = (req.headers["x-user-role"] || "user").toLowerCase();
  const isAdmin = rol === "admin";

  res.json({
    nodos: isAdmin ? db.nodos : db.nodos.filter((n) => n.estado !== "Mantenimiento"),
    sesiones: db.sesiones,
    listaEspera: db.listaEspera || [],
    clientes: isAdmin ? db.clientes : [],
    bitacora: isAdmin ? db.bitacora : [],
    ajustes: isAdmin ? db.ajustes : null
  });
});

// Solo ADMIN: Agregar equipo (IP automática desde Ajustes y usuario por defecto)
app.post("/api/nodos", requireAdmin, (req, res) => {
  const { nombre, cliente, so, tecnico } = req.body;
  const db = readDB();
  const num = String(db.nodos.length + 1).padStart(3, "0");

  const serverIp = (db.ajustes && db.ajustes.serverIp) ? db.ajustes.serverIp : "192.168.10.1";
  const partes = serverIp.split(".");
  const prefijo = partes.length === 4 ? `${partes[0]}.${partes[1]}.${partes[2]}.` : "192.168.10.";

  let hostNum = 10 + db.nodos.length;
  let ipAsignada = `${prefijo}${hostNum}`;
  while (db.nodos.some((n) => n.ip === ipAsignada)) {
    hostNum++;
    ipAsignada = `${prefijo}${hostNum}`;
  }

  const nuevo = {
    id: `CCR-${num}`,
    nombre,
    cliente: cliente || tecnico || "Administrador CCR",
    ip: ipAsignada,
    so,
    estado: "En línea"
  };

  db.nodos.push(nuevo);
  addLog(db, nuevo.id, `Alta de nuevo nodo: ${nuevo.nombre} (${ipAsignada})`, tecnico, "Completado");
  writeDB(db);
  res.status(201).json(nuevo);
});

// Solo ADMIN: Cambiar estado de equipo
app.patch("/api/nodos/:id/estado", requireAdmin, (req, res) => {
  const { estado, tecnico } = req.body;
  const estadosValidos = ["En línea", "En sesión", "Mantenimiento"];
  if (!estadosValidos.includes(estado)) {
    return res.status(400).json({ error: "Estado de equipo no válido." });
  }

  const db = readDB();
  const nodo = db.nodos.find((n) => n.id === req.params.id);

  if (!nodo) {
    return res.status(404).json({ error: "Equipo no encontrado." });
  }

  nodo.estado = estado;
  addLog(db, nodo.id, `Cambio de estado a ${estado}`, tecnico, "Completado");
  writeDB(db);
  res.json(nodo);
});

// Solo ADMIN: Eliminar equipo
app.delete("/api/nodos/:id", requireAdmin, (req, res) => {
  const { tecnico } = req.body || {};
  const db = readDB();
  const idx = db.nodos.findIndex((n) => n.id === req.params.id);

  if (idx === -1) {
    return res.status(404).json({ error: "Equipo no encontrado." });
  }

  const eliminado = db.nodos[idx];
  db.nodos.splice(idx, 1);
  db.sesiones = db.sesiones.filter((s) => s.equipoId !== eliminado.id);

  addLog(db, eliminado.id, `Baja definitiva de equipo: ${eliminado.nombre}`, tecnico, "Completado");
  writeDB(db);
  res.json({ ok: true });
});

// ADMIN y USUARIO: Iniciar / asignar sesión remota con motivo
app.post("/api/sesiones", (req, res) => {
  const { equipoId, motivo, tecnico, usuario } = req.body;
  const db = readDB();
  db.listaEspera = Array.isArray(db.listaEspera) ? db.listaEspera : [];
  const rol = (req.headers["x-user-role"] || "user").toLowerCase();
  const userId = (req.headers["x-user-id"] || "").trim();
  const nodo = db.nodos.find((n) => n.id === equipoId);

  if (!nodo) {
    return res.status(404).json({ error: "Equipo no encontrado." });
  }

  if (nodo.estado !== "En línea") {
    return res.status(409).json({ error: "El equipo seleccionado no está disponible." });
  }

  if (rol !== "admin" && db.listaEspera.length > 0 && db.listaEspera[0].userId !== userId) {
    return res.status(409).json({ error: "Hay usuarios antes que tú en la lista de espera." });
  }

  const responsable = usuario || tecnico || "Usuario CCR";
  nodo.estado = "En sesión";
  if (userId) {
    db.listaEspera = db.listaEspera.filter((entrada) => entrada.userId !== userId);
  }

  const nuevaSesion = {
    idSes: "SES-" + Math.floor(100 + Math.random() * 900),
    equipoId: nodo.id,
    equipoNombre: nodo.nombre,
    usuario: responsable,
    motivo: motivo || "Solo uso libre",
    segundos: 0
  };

  db.sesiones.push(nuevaSesion);
  addLog(db, nodo.id, `Uso asignado (${nuevaSesion.idSes}) - Motivo: ${nuevaSesion.motivo}`, responsable, "En proceso");
  writeDB(db);
  res.status(201).json(nuevaSesion);
});

// USUARIO: Agregar a la lista de espera (una entrada por usuario)
app.post("/api/lista-espera", (req, res) => {
  const userId = (req.headers["x-user-id"] || "").trim();
  const nombre = (req.body.nombre || "").trim();
  if (!userId || !nombre) {
    return res.status(400).json({ error: "No se pudo identificar al usuario para la lista de espera." });
  }

  const db = readDB();
  db.listaEspera = Array.isArray(db.listaEspera) ? db.listaEspera : [];
  const existente = db.listaEspera.find((entrada) => entrada.userId === userId);

  if (!existente) {
    const disponibles = db.nodos.some((nodo) => nodo.estado === "En línea");
    if (disponibles) {
      return res.status(409).json({ error: "Hay computadoras disponibles; selecciona una para iniciar." });
    }

    db.listaEspera.push({ userId, nombre, joinedAt: new Date().toISOString() });
    writeDB(db);
  }

  const posicion = db.listaEspera.findIndex((entrada) => entrada.userId === userId) + 1;
  res.status(existente ? 200 : 201).json({ posicion, listaEspera: db.listaEspera });
});

// USUARIO: Salir de la lista de espera
app.delete("/api/lista-espera", (req, res) => {
  const userId = (req.headers["x-user-id"] || "").trim();
  if (!userId) {
    return res.status(400).json({ error: "No se pudo identificar al usuario." });
  }

  const db = readDB();
  db.listaEspera = Array.isArray(db.listaEspera) ? db.listaEspera : [];
  const listaActualizada = db.listaEspera.filter((entrada) => entrada.userId !== userId);
  if (listaActualizada.length !== db.listaEspera.length) {
    db.listaEspera = listaActualizada;
    writeDB(db);
  }

  res.json({ ok: true, listaEspera: db.listaEspera });
});

// ADMIN (cualquier sesión) y USUARIO (solo su propia sesión): Finalizar / liberar sesión remota
app.delete("/api/sesiones/:idSes", (req, res) => {
  const { tecnico, usuario } = req.body || {};
  const rol = (req.headers["x-user-role"] || "user").toLowerCase();
  const db = readDB();
  const idx = db.sesiones.findIndex((s) => s.idSes === req.params.idSes);

  if (idx === -1) {
    return res.status(404).json({ error: "Sesión no encontrada." });
  }

  const sesion = db.sesiones[idx];
  const solicitante = (usuario || tecnico || "").trim().toLowerCase();
  const duenoSesion = (sesion.usuario || "").trim().toLowerCase();

  if (rol !== "admin" && (!solicitante || solicitante !== duenoSesion)) {
    return res.status(403).json({ error: "Solo puedes finalizar tu propia sesión activa." });
  }

  const nodo = db.nodos.find((n) => n.id === sesion.equipoId);
  if (nodo) nodo.estado = "En línea";

  const actor = usuario || tecnico || sesion.usuario || "Usuario CCR";
  db.sesiones.splice(idx, 1);
  addLog(db, sesion.equipoId, `Sesión finalizada (${sesion.motivo})`, actor, "Completado");
  writeDB(db);
  res.json({ ok: true });
});

// Solo ADMIN: Registrar cliente
app.post("/api/clientes", requireAdmin, (req, res) => {
  const { empresa, contacto, plan, tecnico } = req.body;
  const db = readDB();
  const num = String(db.clientes.length + 1).padStart(2, "0");

  const nuevoCliente = {
    id: `CLI-${num}`,
    empresa,
    contacto,
    plan,
    equipos: 1
  };

  db.clientes.push(nuevoCliente);
  addLog(db, nuevoCliente.id, `Alta de cliente: ${nuevoCliente.empresa}`, tecnico, "Completado");
  writeDB(db);
  res.status(201).json(nuevoCliente);
});

// Solo ADMIN: Eliminar cliente
app.delete("/api/clientes/:id", requireAdmin, (req, res) => {
  const { tecnico } = req.body || {};
  const db = readDB();
  const idx = db.clientes.findIndex((c) => c.id === req.params.id);

  if (idx === -1) {
    return res.status(404).json({ error: "Cliente no encontrado." });
  }

  const eliminado = db.clientes[idx];
  db.clientes.splice(idx, 1);
  addLog(db, eliminado.id, `Baja de cliente: ${eliminado.empresa}`, tecnico, "Completado");
  writeDB(db);
  res.json({ ok: true });
});

// Solo ADMIN: Eliminar registro de bitácora
app.delete("/api/bitacora/:folio", requireAdmin, (req, res) => {
  const db = readDB();
  const idx = db.bitacora.findIndex((b) => b.folio === req.params.folio);

  if (idx === -1) {
    return res.status(404).json({ error: "Registro no encontrado." });
  }

  db.bitacora.splice(idx, 1);
  writeDB(db);
  res.json({ ok: true });
});

// Solo ADMIN: Guardar ajustes
app.put("/api/ajustes", requireAdmin, (req, res) => {
  const db = readDB();
  db.ajustes = { ...db.ajustes, ...req.body };
  writeDB(db);
  res.json(db.ajustes);
});

const { registerTranslateRoute } = require("./translate-route");

registerTranslateRoute(app);

app.listen(PORT, () => {
  console.log(`Servidor CCR corriendo en http://localhost:${3000}`);
});
