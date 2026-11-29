const express = require('express');
const multer = require('multer');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3001;
const FREESOUND_API_KEY = process.env.FREESOUND_API_KEY || process.env.VITE_FREESOUND_API_KEY || '';

// 1. Habilitar CORS (Frontend en Vercel y desarrollo local en VS Code)
app.use(cors({
    origin: [
        'https://mi-app-musical-frontend.vercel.app',
        'http://localhost:5500',
        'http://127.0.0.1:5500',
        'http://localhost:5173',
        'http://localhost:3000'
    ]
}));
app.use(express.json({ limit: '25mb' }));

// 2. Carpetas de almacenamiento de audio y datos JSON
const carpetaInstrumentos = path.join(__dirname, 'instrumentos');
const carpetaSamples = path.join(__dirname, 'samples');
const rutaSeedData = path.join(__dirname, 'seedData.json');
const rutaDatabase = path.join(__dirname, 'database.json');

if (!fs.existsSync(carpetaInstrumentos)) fs.mkdirSync(carpetaInstrumentos, { recursive: true });
if (!fs.existsSync(carpetaSamples)) fs.mkdirSync(carpetaSamples, { recursive: true });

app.use('/samples', express.static(carpetaSamples));

// Inicializar database.json desde seedData.json si no existe
function leerBaseDeDatos() {
    if (!fs.existsSync(rutaDatabase)) {
        if (fs.existsSync(rutaSeedData)) {
            const seed = fs.readFileSync(rutaSeedData, 'utf8');
            fs.writeFileSync(rutaDatabase, seed, 'utf8');
            return JSON.parse(seed);
        }
        const vacia = { instrumentos: [], estilos_musicales: [], proyectos: [] };
        fs.writeFileSync(rutaDatabase, JSON.stringify(vacia, null, 2), 'utf8');
        return vacia;
    }
    return JSON.parse(fs.readFileSync(rutaDatabase, 'utf8'));
}

function guardarBaseDeDatos(data) {
    fs.writeFileSync(rutaDatabase, JSON.stringify(data, null, 2), 'utf8');
}

// 3. Configurar Multer para .sf2 y samples de audio (WAV/FLAC/MP3/OGG)
const storageSf2 = multer.diskStorage({
    destination: (req, file, cb) => cb(null, carpetaInstrumentos),
    filename: (req, file, cb) => cb(null, file.originalname)
});

const uploadSf2 = multer({
    storage: storageSf2,
    fileFilter: (req, file, cb) => {
        if (path.extname(file.originalname).toLowerCase() === '.sf2') {
            cb(null, true);
        } else {
            cb(new Error('Solo se permiten archivos .sf2'));
        }
    }
});

const storageSamples = multer.diskStorage({
    destination: (req, file, cb) => cb(null, carpetaSamples),
    filename: (req, file, cb) => {
        const cleanName = `${Date.now()}_${file.originalname.replace(/\s+/g, '_')}`;
        cb(null, cleanName);
    }
});

const uploadSample = multer({
    storage: storageSamples,
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (['.wav', '.flac', '.mp3', '.ogg', '.webm'].includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error('Formato de audio no soportado (use WAV, FLAC, MP3 u OGG)'));
        }
    }
});

// =========================================================================
// 4. RUTAS EXISTENTES (.sf2) - 100% COMPATIBLES
// =========================================================================
app.post('/subir-instrumento', uploadSf2.single('archivo'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No se subió ningún archivo' });
    }
    res.json({
        mensaje: 'Instrumento .sf2 subido correctamente',
        archivo: req.file.filename
    });
});

app.get('/instrumentos', (req, res) => {
    fs.readdir(carpetaInstrumentos, (err, files) => {
        if (err) {
            return res.status(500).json({ error: 'Error al leer la carpeta' });
        }
        const sf2Files = files.filter(f => f.endsWith('.sf2'));
        res.json(sf2Files);
    });
});

app.get('/instrumentos/:nombre', (req, res) => {
    const filePath = path.join(carpetaInstrumentos, req.params.nombre);
    if (fs.existsSync(filePath)) {
        res.download(filePath, req.params.nombre, (err) => {
            if (err && !res.headersSent) {
                res.status(500).send('Error al descargar el archivo');
            }
        });
    } else {
        res.status(404).json({ error: 'Instrumento no encontrado' });
    }
});

// =========================================================================
// 5. RUTAS ETHNOREAPER STUDIO (CATÁLOGO, JSON MASIVO, ESTILOS, PROYECTOS)
// =========================================================================
app.get('/api/catalogo', (req, res) => {
    try {
        const db = leerBaseDeDatos();
        res.json(db);
    } catch (error) {
        res.status(500).json({ error: 'Error al leer catálogo' });
    }
});

// Subir sample de audio (WAV/FLAC/MP3) desde Mi Panel
app.post('/api/subir-sample', uploadSample.single('sample'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No se recibió archivo de audio' });
    }
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    res.json({
        mensaje: 'Sample subido con éxito',
        url: `${baseUrl}/samples/${req.file.filename}`,
        filename: req.file.filename
    });
});

// Importación Masiva JSON (Instrumentos y/o Estilos Musicales)
app.post('/api/catalogo/importar', (req, res) => {
    try {
        const db = leerBaseDeDatos();
        const payload = req.body;
        const nuevosInst = payload.instrumentos || payload.instrumentos_adicionales || [];
        const nuevosEstilos = payload.estilos_musicales || [];

        let agregadosInst = 0;
        let agregadosEstilos = 0;

        if (Array.isArray(nuevosInst)) {
            const nombresExistentes = new Set(db.instrumentos.map(i => i.nombre.toLowerCase().trim()));
            let maxId = db.instrumentos.reduce((max, i) => Math.max(max, i.id || 0), 0);

            nuevosInst.forEach(item => {
                if (item.nombre && !nombresExistentes.has(item.nombre.toLowerCase().trim())) {
                    maxId++;
                    db.instrumentos.push({
                        id: maxId,
                        nombre: item.nombre,
                        categoria: item.categoria || 'Étnicos',
                        origen_cultural: item.origen_cultural || 'Tradicional',
                        nota_raiz: item.nota_raiz || 'C4',
                        freesound_query: item.freesound_query || item.nombre,
                        archivo_audio_url: item.archivo_audio_url || '',
                        envolvente_adsr: item.envolvente_adsr || item.envolvente_adsr_json || {
                            attack: 0.01, decay: 0.3, sustain: 0.5, release: 0.3
                        },
                        descripcion_corta: item.descripcion_corta || ''
                    });
                    nombresExistentes.add(item.nombre.toLowerCase().trim());
                    agregadosInst++;
                }
            });
        }

        if (Array.isArray(nuevosEstilos)) {
            const estilosExistentes = new Set(db.estilos_musicales.map(e => e.nombre.toLowerCase().trim()));
            let maxIdEst = db.estilos_musicales.reduce((max, e) => Math.max(max, e.id || 0), 0);

            nuevosEstilos.forEach(est => {
                if (est.nombre && !estilosExistentes.has(est.nombre.toLowerCase().trim())) {
                    maxIdEst++;
                    db.estilos_musicales.push({
                        id: maxIdEst,
                        nombre: est.nombre,
                        bpm_base: est.bpm_base || 100,
                        escala_cuantizacion: est.escala_cuantizacion || 'Pentatónica Menor',
                        compas: est.compas || '4/4',
                        swing_porcentaje: est.swing_porcentaje || 0,
                        fx_sugeridos: est.fx_sugeridos || est.fx_sugeridos_json || {},
                        plantilla_pistas: est.plantilla_pistas || est.plantilla_pistas_json || []
                    });
                    estilosExistentes.add(est.nombre.toLowerCase().trim());
                    agregadosEstilos++;
                }
            });
        }

        guardarBaseDeDatos(db);
        res.json({
            mensaje: 'Importación completada',
            agregadosInstrumentos: agregadosInst,
            agregadosEstilos: agregadosEstilos,
            catalogo: db
        });
    } catch (error) {
        console.error('Error importando JSON:', error);
        res.status(500).json({ error: 'Error al procesar el JSON masivo' });
    }
});

// CRUD Estilos Musicales
app.post('/api/estilos', (req, res) => {
    const db = leerBaseDeDatos();
    const nuevo = req.body;
    const maxId = db.estilos_musicales.reduce((max, e) => Math.max(max, e.id || 0), 0);
    const estiloGuardado = {
        id: maxId + 1,
        nombre: nuevo.nombre,
        bpm_base: Number(nuevo.bpm_base) || 100,
        escala_cuantizacion: nuevo.escala_cuantizacion || 'Cromática',
        compas: nuevo.compas || '4/4',
        swing_porcentaje: Number(nuevo.swing_porcentaje) || 0,
        fx_sugeridos: nuevo.fx_sugeridos || { autowah: false, flanger: false, delay: 'off', reverb: 'Sala' },
        plantilla_pistas: nuevo.plantilla_pistas || []
    };
    db.estilos_musicales.push(estiloGuardado);
    guardarBaseDeDatos(db);
    res.json(estiloGuardado);
});

app.delete('/api/estilos/:id', (req, res) => {
    const db = leerBaseDeDatos();
    const id = Number(req.params.id);
    db.estilos_musicales = db.estilos_musicales.filter(e => e.id !== id);
    guardarBaseDeDatos(db);
    res.json({ ok: true });
});
// Guardar Proyecto / Sesión Tiny Desk
app.post('/api/proyectos', (req, res) => {
const db = leerBaseDeDatos();
const proyecto = {
id: Date.now(),
titulo: req.body.titulo || 'Sesión Tiny Desk Sin Título',
estilo_id: req.body.estilo_id || null,
bpm: req.body.bpm || 120,
pistas_audio_midi: req.body.pistas_audio_midi || [],
pistas_video: (req.body.pistas_video || []).slice(0, 3),
creditos: req.body.creditos || {},
fecha_modificacion: new Date().toISOString()
};
db.proyectos.unshift(proyecto);
guardarBaseDeDatos(db);
res.json(proyecto);
});
// =========================================================================
// 6. PROXY FREESOUND API v2 (Usa FREESOUND_API_KEY en Render)
// =========================================================================
app.get('/api/freesound', async (req, res) => {
const query = req.query.q || 'ethnic flute';
const tag = req.query.tag || '';
const page = req.query.page || '1';
const apiKey = req.query.token || FREESOUND_API_KEY;
if (!apiKey) {
return res.status(400).json({
error: 'Falta FREESOUND_API_KEY en las variables de entorno de Render.'
});
}
try {
let filters = 'duration:[0.5 TO 15.0]';
        if (tag) filters += ` tag:${tag}`;

        const params = new URLSearchParams({
            query,
            filter: filters,
            sort: 'rating_desc',
            fields: 'id,name,tags,duration,license,username,previews,images',
            page: String(page),
            page_size: '20',
            token: apiKey
        });

        const response = await fetch(`https://freesound.org{params.toString()}`);
        if (!response.ok) {
            return res.status(response.status).json({ error: `Freesound respondió ${response.status}` });
        }

const data = await response.json();
res.json({
total: data.count,
instruments: (data.results || []).map(sound => ({
externalId: sound.id,
nombre: sound.name.replace(/.[^/.]+$/, ''),
autor: sound.username,
duracion: Number(sound.duration.toFixed(2)),
etiquetas: sound.tags,
licencia: sound.license,
audioUrlOgg: sound.previews?.['preview-hq-ogg'] || '',
audioUrlMp3: sound.previews?.['preview-hq-mp3'] || '',
waveformImg: sound.images?.waveform_m || null
}))
});
} catch (error) {
console.error('Error en proxy Freesound:', error);
res.status(500).json({ error: 'Error consultando Freesound API v2' });
}
});
// Iniciar servidor
leerBaseDeDatos();
    console.log(`EthnoReaper Studio Backend escuchando en puerto ${PORT}`);
// ==========================================================================
// CONTROL DE ACCESO, ROLES Y LÍMITE DE 2 DISPOSITIVOS POR USUARIO
// ==========================================================================
const ADMIN_EMAIL = "observatoriochakana@gmail.com";
const ADMIN_PASS = "tierra12345";

function ensureUsersTable(db) {
  if (!Array.isArray(db.usuarios_autorizados)) {
    db.usuarios_autorizados = [];
  }
}

app.post("/api/auth/login", (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const deviceId = String(req.body.deviceId || "unknown-device");

  if (!email) {
    return res.status(400).json({ error: "Ingresa un correo electrónico válido." });
  }

  if (email === ADMIN_EMAIL) {
    if (password !== ADMIN_PASS) {
      return res.status(401).json({ error: "Clave de administrador incorrecta." });
    }
    return res.json({ ok: true, role: "admin", email: ADMIN_EMAIL });
  }

  const db = readDB();
  ensureUsersTable(db);
  const user = db.usuarios_autorizados.find(u => u.email === email);

  if (!user) {
    return res.status(403).json({
      error: "Correo no autorizado. Solicita al administrador que libere tu acceso."
    });
  }

  if (!Array.isArray(user.devices)) user.devices = [];

  if (!user.devices.includes(deviceId)) {
    if (user.devices.length >= 2) {
      return res.status(403).json({
        error: "Límite alcanzado: este correo ya está activo en 2 dispositivos."
      });
    }
    user.devices.push(deviceId);
    writeDB(db);
  }

  return res.json({
    ok: true,
    role: "user",
    email: user.email,
    devicesUsed: user.devices.length
  });
});

app.get("/api/admin/users", (req, res) => {
  const adminEmail = String(req.headers["x-admin-email"] || "").toLowerCase();
  if (adminEmail !== ADMIN_EMAIL) return res.status(403).json({ error: "Acceso denegado." });
  const db = readDB();
  ensureUsersTable(db);
  res.json({ users: db.usuarios_autorizados });
});

app.post("/api/admin/users", (req, res) => {
  const adminEmail = String(req.headers["x-admin-email"] || "").toLowerCase();
  const newEmail = String(req.body.email || "").trim().toLowerCase();
  if (adminEmail !== ADMIN_EMAIL) return res.status(403).json({ error: "Acceso denegado." });
  if (!newEmail || !newEmail.includes("@")) {
    return res.status(400).json({ error: "Correo electrónico inválido." });
  }

  const db = readDB();
  ensureUsersTable(db);
  if (db.usuarios_autorizados.some(u => u.email === newEmail)) {
    return res.status(400).json({ error: "Ese correo ya está liberado." });
  }

  db.usuarios_autorizados.push({
    email: newEmail,
    devices: [],
    createdAt: new Date().toISOString()
  });
  writeDB(db);
  res.json({ ok: true, users: db.usuarios_autorizados });
});

app.post("/api/admin/users/reset-devices", (req, res) => {
  const adminEmail = String(req.headers["x-admin-email"] || "").toLowerCase();
  const targetEmail = String(req.body.email || "").trim().toLowerCase();
  if (adminEmail !== ADMIN_EMAIL) return res.status(403).json({ error: "Acceso denegado." });

  const db = readDB();
  ensureUsersTable(db);
  const user = db.usuarios_autorizados.find(u => u.email === targetEmail);
  if (user) {
    user.devices = [];
    writeDB(db);
  }
  res.json({ ok: true, users: db.usuarios_autorizados });
});

app.delete("/api/admin/users", (req, res) => {
  const adminEmail = String(req.headers["x-admin-email"] || "").toLowerCase();
  const targetEmail = String(req.body.email || "").trim().toLowerCase();
  if (adminEmail !== ADMIN_EMAIL) return res.status(403).json({ error: "Acceso denegado." });

  const db = readDB();
  ensureUsersTable(db);
  db.usuarios_autorizados = db.usuarios_autorizados.filter(u => u.email !== targetEmail);
  writeDB(db);
  res.json({ ok: true, users: db.usuarios_autorizados });
});

// ==========================================================================
// CONTROL DE ACCESO, ROLES Y LÍMITE DE 2 DISPOSITIVOS POR USUARIO
// ==========================================================================
const ADMIN_EMAIL = "observatoriochakana@gmail.com";
const ADMIN_PASS = "tierra12345";

function ensureUsersTable(db) {
  if (!Array.isArray(db.usuarios_autorizados)) db.usuarios_autorizados = [];
}

app.post("/api/auth/login", (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const deviceId = String(req.body.deviceId || "unknown-device");

  if (!email) return res.status(400).json({ error: "Ingresa un correo electrónico válido." });

  if (email === ADMIN_EMAIL) {
    if (password !== ADMIN_PASS) return res.status(401).json({ error: "Clave de administrador incorrecta." });
    return res.json({ ok: true, role: "admin", email: ADMIN_EMAIL });
  }

  const db = readDB();
  ensureUsersTable(db);
  const user = db.usuarios_autorizados.find(u => u.email === email);
  if (!user) return res.status(403).json({ error: "Correo no autorizado. Solicita acceso al administrador." });

  if (!Array.isArray(user.devices)) user.devices = [];
  if (!user.devices.includes(deviceId)) {
    if (user.devices.length >= 2) {
      return res.status(403).json({ error: "Límite alcanzado: este correo ya está activo en 2 dispositivos." });
    }
    user.devices.push(deviceId);
    writeDB(db);
  }
  return res.json({ ok: true, role: "user", email: user.email, devicesUsed: user.devices.length });
});

app.get("/api/admin/users", (req, res) => {
  if (String(req.headers["x-admin-email"] || "").toLowerCase() !== ADMIN_EMAIL) return res.status(403).json({ error: "Acceso denegado." });
  const db = readDB();
  ensureUsersTable(db);
  res.json({ users: db.usuarios_autorizados });
});

app.post("/api/admin/users", (req, res) => {
  if (String(req.headers["x-admin-email"] || "").toLowerCase() !== ADMIN_EMAIL) return res.status(403).json({ error: "Acceso denegado." });
  const newEmail = String(req.body.email || "").trim().toLowerCase();
  if (!newEmail || !newEmail.includes("@")) return res.status(400).json({ error: "Correo electrónico inválido." });

  const db = readDB();
  ensureUsersTable(db);
  if (db.usuarios_autorizados.some(u => u.email === newEmail)) return res.status(400).json({ error: "Ese correo ya está liberado." });

  db.usuarios_autorizados.push({ email: newEmail, devices: [], createdAt: new Date().toISOString() });
  writeDB(db);
  res.json({ ok: true, users: db.usuarios_autorizados });
});

app.post("/api/admin/users/reset-devices", (req, res) => {
  if (String(req.headers["x-admin-email"] || "").toLowerCase() !== ADMIN_EMAIL) return res.status(403).json({ error: "Acceso denegado." });
  const targetEmail = String(req.body.email || "").trim().toLowerCase();
  const db = readDB();
  ensureUsersTable(db);
  const user = db.usuarios_autorizados.find(u => u.email === targetEmail);
  if (user) { user.devices = []; writeDB(db); }
  res.json({ ok: true, users: db.usuarios_autorizados });
});

app.delete("/api/admin/users", (req, res) => {
  if (String(req.headers["x-admin-email"] || "").toLowerCase() !== ADMIN_EMAIL) return res.status(403).json({ error: "Acceso denegado." });
  const targetEmail = String(req.body.email || "").trim().toLowerCase();
  const db = readDB();
  ensureUsersTable(db);
  db.usuarios_autorizados = db.usuarios_autorizados.filter(u => u.email !== targetEmail);
  writeDB(db);
  res.json({ ok: true, users: db.usuarios_autorizados });
});

app.listen(PORT, () => {
  console.log(`Servidor EthnoReaper Studio corriendo en el puerto ${PORT}`);
});
