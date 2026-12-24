require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");

const app = express();

/* =========================================
   CONFIGURATION
========================================= */

const PORT = process.env.PORT || 10000;

// Connexion directe à PostgreSQL
const DATABASE_URL = "postgresql://copperbelt_user:C4UmWq8NpNcxEJO4bDlBpN1llDBMRnPU@dpg-dcmb9vp42hec73e198h0-a.oregon-postgres.render.com/copperbelt";

const JWT_SECRET = process.env.JWT_SECRET;

const ADMIN_API_KEY = process.env.ADMIN_API_KEY;

if (!DATABASE_URL || DATABASE_URL.includes("COLLE_TA_")) {
  console.error("ERREUR : URL PostgreSQL invalide.");
  process.exit(1);
}

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error("ERREUR : JWT_SECRET doit contenir au moins 32 caractères.");
  process.exit(1);
}

/* =========================================
   CONNEXION POSTGRESQL
========================================= */

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "false"
    ? false
    : { rejectUnauthorized: false },

  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on("error", (error) => {
  console.error("Erreur PostgreSQL :", error.message);
});

/* =========================================
   MIDDLEWARES
========================================= */

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(helmet());

const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map(origin => origin.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    // Autorise les appels sans Origin, notamment certains outils serveur.
    if (!origin) return callback(null, true);

    // Sans liste configurée, les origines sont autorisées.
    if (allowedOrigins.length === 0) {
      return callback(null, true);
    }

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error("Origine non autorisée."));
  },
  methods: ["GET", "POST", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Admin-Key"]
}));

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Trop de tentatives. Réessayez dans quelques minutes."
  }
});

/* =========================================
   OUTILS
========================================= */

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeEmail(value) {
  return clean(value).toLowerCase();
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function createToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role
    },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

function publicUser(user) {
  return {
    id: user.id,
    nom: user.nom,
    postnom: user.postnom,
    email: user.email,
    service: user.service,
    role: user.role,
    actif: user.is_active,
    date_creation: user.created_at
  };
}

/* =========================================
   AUTHENTIFICATION
========================================= */

function authenticate(req, res, next) {
  const header = req.headers.authorization || "";

  if (!header.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      message: "Authentification requise."
    });
  }

  const token = header.slice(7);

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Session invalide ou expirée."
    });
  }
}

/* =========================================
   PROTECTION ADMIN
========================================= */

function authenticateAdmin(req, res, next) {
  if (!ADMIN_API_KEY) {
    return res.status(503).json({
      success: false,
      message: "Accès administrateur non configuré."
    });
  }

  const provided = req.headers["x-admin-key"];

  if (typeof provided !== "string") {
    return res.status(401).json({
      success: false,
      message: "Clé administrateur manquante."
    });
  }

  const expectedBuffer = Buffer.from(ADMIN_API_KEY);
  const providedBuffer = Buffer.from(provided);

  if (
    expectedBuffer.length !== providedBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, providedBuffer)
  ) {
    return res.status(403).json({
      success: false,
      message: "Accès refusé."
    });
  }

  next();
}

/* =========================================
   INITIALISATION DES TABLES
========================================= */

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      nom VARCHAR(100) NOT NULL,
      postnom VARCHAR(100) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      service VARCHAR(150) NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'user',
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS service_requests (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
      nom VARCHAR(100) NOT NULL,
      email VARCHAR(255) NOT NULL,
      service VARCHAR(150) NOT NULL,
      message TEXT,
      status VARCHAR(30) NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_users_created_at
    ON users(created_at DESC);
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_service_requests_created_at
    ON service_requests(created_at DESC);
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_service_requests_status
    ON service_requests(status);
  `);

  console.log("Base de données initialisée.");
}

/* =========================================
   ACCUEIL ET TEST API
========================================= */

app.get("/", (req, res) => {
  res.json({
    success: true,
    name: "Copperbelt Leadvision API",
    version: "1.0.0",
    message: "Le serveur fonctionne correctement."
  });
});

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      server: "online",
      database: "connected",
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(503).json({
      success: false,
      server: "online",
      database: "disconnected"
    });
  }
});

/* =========================================
   INSCRIPTION
   POST /api/inscription
========================================= */

app.post("/api/inscription", authLimiter, async (req, res) => {
  try {
    const nom = clean(req.body.nom);
    const postnom = clean(req.body.postnom);
    const email = normalizeEmail(req.body.email);
    const service = clean(req.body.service);
    const password = req.body.password;

    if (!nom || !postnom || !email || !service || !password) {
      return res.status(400).json({
        success: false,
        message: "Tous les champs obligatoires doivent être remplis."
      });
    }

    if (nom.length > 100 || postnom.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Le nom ou le postnom est trop long."
      });
    }

    if (!validEmail(email) || email.length > 255) {
      return res.status(400).json({
        success: false,
        message: "Adresse e-mail invalide."
      });
    }

    if (typeof password !== "string" || password.length < 6) {
      return res.status(400).json({
        success: false,
        message: "Le mot de passe doit contenir au moins 6 caractères."
      });
    }

    if (password.length > 128) {
      return res.status(400).json({
        success: false,
        message: "Le mot de passe est trop long."
      });
    }

    if (service.length > 150) {
      return res.status(400).json({
        success: false,
        message: "Le service sélectionné est invalide."
      });
    }

    const existing = await pool.query(
      "SELECT id FROM users WHERE email = $1",
      [email]
    );

    if (existing.rows.length > 0) {
      return res.status(409).json({
        success: false,
        message: "Cette adresse e-mail possède déjà un compte."
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users
       (nom, postnom, email, password_hash, service)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, nom, postnom, email, service, role,
                 is_active, created_at`,
      [nom, postnom, email, passwordHash, service]
    );

    const user = result.rows[0];
    const token = createToken(user);

    return res.status(201).json({
      success: true,
      message: "Votre compte a été créé avec succès.",
      token,
      user: publicUser(user)
    });

  } catch (error) {
    console.error("Erreur inscription :", error.message);

    if (error.code === "23505") {
      return res.status(409).json({
        success: false,
        message: "Cette adresse e-mail est déjà utilisée."
      });
    }

    return res.status(500).json({
      success: false,
      message: "Une erreur est survenue lors de l'inscription."
    });
  }
});

/* =========================================
   CONNEXION
   POST /api/connexion
========================================= */

app.post("/api/connexion", authLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const password = req.body.password;

    if (!email || typeof password !== "string" || !password) {
      return res.status(400).json({
        success: false,
        message: "Veuillez renseigner votre e-mail et votre mot de passe."
      });
    }

    const result = await pool.query(
      `SELECT id, nom, postnom, email, password_hash,
              service, role, is_active, created_at
       FROM users
       WHERE email = $1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: "Identifiants incorrects."
      });
    }

    const user = result.rows[0];

    const passwordValid = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!passwordValid) {
      return res.status(401).json({
        success: false,
        message: "Identifiants incorrects."
      });
    }

    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        message: "Ce compte est actuellement désactivé."
      });
    }

    const token = createToken(user);

    return res.json({
      success: true,
      message: "Connexion réussie.",
      token,
      user: publicUser(user)
    });

  } catch (error) {
    console.error("Erreur connexion :", error.message);

    return res.status(500).json({
      success: false,
      message: "Impossible de vous connecter pour le moment."
    });
  }
});

/* =========================================
   PROFIL UTILISATEUR
   GET /api/profil
========================================= */

app.get("/api/profil", authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, nom, postnom, email, service,
              role, is_active, created_at
       FROM users
       WHERE id = $1`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Utilisateur introuvable."
      });
    }

    if (!result.rows[0].is_active) {
      return res.status(403).json({
        success: false,
        message: "Ce compte est désactivé."
      });
    }

    return res.json({
      success: true,
      user: publicUser(result.rows[0])
    });

  } catch (error) {
    console.error("Erreur profil :", error.message);

    return res.status(500).json({
      success: false,
      message: "Impossible de récupérer le profil."
    });
  }
});

/* =========================================
   DEMANDE D'ACCOMPAGNEMENT
   POST /api/demandes
   Authentification obligatoire
========================================= */

app.post("/api/demandes", authenticate, async (req, res) => {
  try {
    const service = clean(req.body.service);
    const message = clean(req.body.message);

    if (!service) {
      return res.status(400).json({
        success: false,
        message: "Veuillez sélectionner un service."
      });
    }

    if (service.length > 150 || message.length > 5000) {
      return res.status(400).json({
        success: false,
        message: "Les informations fournies sont trop longues."
      });
    }

    const userResult = await pool.query(
      `SELECT id, nom, email, is_active
       FROM users
       WHERE id = $1`,
      [req.user.id]
    );

    if (
      userResult.rows.length === 0 ||
      !userResult.rows[0].is_active
    ) {
      return res.status(403).json({
        success: false,
        message: "Compte indisponible."
      });
    }

    const user = userResult.rows[0];

    const result = await pool.query(
      `INSERT INTO service_requests
       (user_id, nom, email, service, message)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, service, message, status, created_at`,
      [user.id, user.nom, user.email, service, message]
    );

    return res.status(201).json({
      success: true,
      message: "Votre demande a bien été enregistrée.",
      demande: result.rows[0]
    });

  } catch (error) {
    console.error("Erreur demande :", error.message);

    return res.status(500).json({
      success: false,
      message: "Impossible d'enregistrer votre demande."
    });
  }
});

/* =========================================
   ADMIN : LISTE DES UTILISATEURS
   GET /api/admin/users
   Header: X-Admin-Key
========================================= */

app.get("/api/admin/users", authenticateAdmin, async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
    );

    const offset = (page - 1) * limit;

    const result = await pool.query(
      `SELECT id, nom, postnom, email, service,
              role, is_active, created_at
       FROM users
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    const count = await pool.query(
      "SELECT COUNT(*)::int AS total FROM users"
    );

    return res.json({
      success: true,
      total: count.rows[0].total,
      page,
      limit,
      users: result.rows.map(publicUser)
    });

  } catch (error) {
    console.error("Erreur liste utilisateurs :", error.message);

    return res.status(500).json({
      success: false,
      message: "Impossible de récupérer les utilisateurs."
    });
  }
});

/* =========================================
   ADMIN : STATISTIQUES
   GET /api/admin/stats
========================================= */

app.get("/api/admin/stats", authenticateAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM users) AS total_users,
        (SELECT COUNT(*)::int FROM users
          WHERE is_active = TRUE) AS active_users,
        (SELECT COUNT(*)::int FROM users
          WHERE is_active = FALSE) AS disabled_users,
        (SELECT COUNT(*)::int FROM users
          WHERE created_at >= CURRENT_DATE) AS users_today,
        (SELECT COUNT(*)::int FROM service_requests) AS total_requests,
        (SELECT COUNT(*)::int FROM service_requests
          WHERE status = 'pending') AS pending_requests
    `);

    return res.json({
      success: true,
      stats: result.rows[0]
    });

  } catch (error) {
    console.error("Erreur statistiques :", error.message);

    return res.status(500).json({
      success: false,
      message: "Impossible de récupérer les statistiques."
    });
  }
});

/* =========================================
   ADMIN : LISTE DES DEMANDES
   GET /api/admin/demandes
========================================= */

app.get("/api/admin/demandes", authenticateAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        d.id,
        d.user_id,
        d.nom,
        d.email,
        d.service,
        d.message,
        d.status,
        d.created_at,
        d.updated_at
      FROM service_requests d
      ORDER BY d.created_at DESC
      LIMIT 100
    `);

    return res.json({
      success: true,
      demandes: result.rows
    });

  } catch (error) {
    console.error("Erreur demandes admin :", error.message);

    return res.status(500).json({
      success: false,
      message: "Impossible de récupérer les demandes."
    });
  }
});

/* =========================================
   ROUTE INCONNUE
========================================= */

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route introuvable.",
    path: req.originalUrl
  });
});

/* =========================================
   GESTION DES ERREURS
========================================= */

app.use((error, req, res, next) => {
  console.error("Erreur serveur :", error.message);

  if (res.headersSent) {
    return next(error);
  }

  res.status(500).json({
    success: false,
    message: "Une erreur interne est survenue."
  });
});

/* =========================================
   DEMARRAGE
========================================= */

async function startServer() {
  try {
    await initializeDatabase();

    app.listen(PORT, "0.0.0.0", () => {
      console.log("-----------------------------------");
      console.log("COPPERBELT LEADVISION API");
      console.log("Version : 1.0.0");
      console.log("Port :", PORT);
      console.log("PostgreSQL : connecté");
      console.log("-----------------------------------");
    });

  } catch (error) {
    console.error("Échec du démarrage :", error.message);
    process.exit(1);
  }
}

startServer();