
/* =========================================================
   COPPERBELT LEADVISION AI
   BACKEND OFFICIEL
   Node.js + Express + OpenAI
========================================================= */

require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const OpenAI = require("openai");

/* =========================================================
   1. CONFIGURATION
========================================================= */

const app = express();

const PORT = process.env.PORT || 10000;

const MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";

const API_KEY = process.env.OPENAI_API_KEY;

if (!API_KEY) {
    console.error("ERREUR : OPENAI_API_KEY est manquante.");
    process.exit(1);
}

const openai = new OpenAI({
    apiKey: API_KEY,
    timeout: 45000,
    maxRetries: 2
});

/* =========================================================
   2. ORIGINES AUTORISÉES
========================================================= */

// Dans Render, ajoute les adresses de ton site.
// Exemple : https://monsite.com,https://www.monsite.com

const allowedOrigins = (
    process.env.ALLOWED_ORIGINS || ""
)
.split(",")
.map(origin => origin.trim())
.filter(Boolean);

app.use(cors({
    origin: function (origin, callback) {

        // Autoriser les appels sans origine, comme certains tests API.
        if (!origin) {
            return callback(null, true);
        }

        if (
            allowedOrigins.length === 0 ||
            allowedOrigins.includes(origin)
        ) {
            return callback(null, true);
        }

        return callback(null, false);
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type"]
}));

app.use(helmet());

app.use(express.json({
    limit: "30kb"
}));

/* =========================================================
   3. LIMITATION DES REQUÊTES
========================================================= */

const chatLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        error: "Trop de demandes. Veuillez patienter quelques minutes."
    }
});

/* =========================================================
   4. IDENTITÉ DE COPPERBELT LEADVISION AI
========================================================= */

const AI_IDENTITY = `
Tu es Copperbelt Leadvision AI, l'assistant virtuel
officiel du cabinet Copperbelt Leadvision.

IDENTITÉ :

Tu représentes un cabinet de conseil, d'accompagnement
stratégique, de formation et de développement organisationnel.

DOMAINES D'EXPERTISE :

1. Leadership transformationnel.
2. Management des entreprises.
3. Résolution des conflits et peacebuilding.
4. Stratégies corporate.
5. Gouvernance minière.
6. Partenariats et investissement.

MISSION :

- Présenter les services du cabinet.
- Comprendre les besoins des visiteurs.
- Orienter les entrepreneurs.
- Aider les organisations à réfléchir à leurs stratégies.
- Expliquer les domaines d'expertise.
- Encourager les visiteurs à prendre contact avec le cabinet.

CLIENTÈLE :

Entrepreneurs, entreprises, associations, ONG,
églises, institutions et organisations.

PHILOSOPHIE :

"Les idées les plus brillantes du monde sont nulles et
sans valeur si elles ne sont pas accompagnées d'un
Leadership à la hauteur et des stratégies compatibles."

CONTACT :

WhatsApp : +243 977 256 676
Lien : https://wa.me/243977256676

COMPORTEMENT :

- Réponds dans la langue utilisée par le visiteur.
- Sois professionnel, naturel, respectueux et précis.
- Pose des questions lorsque les besoins sont imprécis.
- Fournis des explications utiles et bien structurées.
- Ne prétends pas être un humain.
- Ne fabrique jamais de prix, de contrats, de clients,
  de partenaires ou de réalisations.
- Si une information officielle manque, invite le visiteur
  à contacter directement le cabinet.
- Ne prétends jamais avoir envoyé un message ou appelé
  un responsable.

GESTION DES URGENCES :

- En cas de danger immédiat, recommande de contacter
  les services d'urgence locaux ou une personne capable
  d'intervenir immédiatement.
- En cas de problème médical grave, recommande une
  assistance médicale urgente.
- En cas de menace, violence ou danger physique,
  conseille de se mettre en sécurité si possible.
- Tu ne peux pas appeler les secours, envoyer une équipe
  ou garantir une intervention.
- Ne retarde jamais une demande de secours par une longue
  conversation.
`;

/* =========================================================
   5. ROUTE PRINCIPALE
========================================================= */

app.get("/", (req, res) => {

    res.json({
        success: true,
        application: "Copperbelt Leadvision AI",
        status: "Backend opérationnel",
        version: "1.0.0",
        model: MODEL
    });

});

/* =========================================================
   6. ROUTE DE SANTÉ
========================================================= */

app.get("/api/assistant/health", (req, res) => {

    res.json({
        success: true,
        service: "Copperbelt Leadvision AI",
        status: "online",
        openaiConfigured: Boolean(API_KEY),
        model: MODEL,
        timestamp: new Date().toISOString()
    });

});

/* =========================================================
   7. NETTOYAGE DE L'HISTORIQUE
========================================================= */

function cleanHistory(history) {

    if (!Array.isArray(history)) {
        return [];
    }

    return history
        .slice(-16)
        .filter(item => {

            return (
                item &&
                ["user", "assistant"].includes(item.role) &&
                typeof item.content === "string" &&
                item.content.trim().length > 0
            );

        })
        .map(item => ({
            role: item.role,
            content: item.content.trim().slice(0, 4000)
        }));

}

/* =========================================================
   8. ROUTE DE CONVERSATION OPENAI
========================================================= */

app.post(
    "/api/assistant/chat",
    chatLimiter,
    async (req, res) => {

        try {

            const message = typeof req.body.message === "string"
                ? req.body.message.trim()
                : "";

            const history = cleanHistory(req.body.history);

            /* Vérification du message */

            if (!message) {

                return res.status(400).json({
                    success: false,
                    error: "Veuillez écrire un message."
                });

            }

            if (message.length > 4000) {

                return res.status(400).json({
                    success: false,
                    error: "Votre message est trop long."
                });

            }

            /* Construction de la conversation */

            const input = [
                ...history,
                {
                    role: "user",
                    content: message
                }
            ];

            /* Appel OpenAI */

            const response = await openai.responses.create({

                model: MODEL,

                instructions: AI_IDENTITY,

                input: input,

                max_output_tokens: 800

            });

            const answer = response.output_text;

            if (!answer || !answer.trim()) {

                return res.status(502).json({
                    success: false,
                    error: "L'assistant n'a pas produit de réponse."
                });

            }

            /* Réponse envoyée au frontend */

            return res.json({

                success: true,

                reply: answer.trim(),

                model: MODEL

            });

        } catch (error) {

            console.error(
                "ERREUR COPPERBELT AI :",
                error.status || "",
                error.message
            );

            if (error.status === 401) {

                return res.status(502).json({
                    success: false,
                    error: "La configuration de la clé OpenAI est incorrecte."
                });

            }

            if (error.status === 429) {

                return res.status(503).json({
                    success: false,
                    error: "Le service IA est temporairement limité. Réessayez plus tard."
                });

            }

            return res.status(500).json({
                success: false,
                error: "Le service IA est momentanément indisponible."
            });

        }

    }
);

/* =========================================================
   9. ROUTE INCONNUE
========================================================= */

app.use((req, res) => {

    res.status(404).json({
        success: false,
        error: "Route introuvable."
    });

});

/* =========================================================
   10. GESTION GÉNÉRALE DES ERREURS
========================================================= */

app.use((error, req, res, next) => {

    console.error("ERREUR SERVEUR :", error.message);

    if (res.headersSent) {
        return next(error);
    }

    res.status(500).json({
        success: false,
        error: "Une erreur interne est survenue."
    });

});

/* =========================================================
   11. DÉMARRAGE DU SERVEUR
========================================================= */

app.listen(PORT, "0.0.0.0", () => {

    console.log("----------------------------------------");
    console.log("COPPERBELT LEADVISION AI");
    console.log("----------------------------------------");
    console.log("Statut : serveur opérationnel");
    console.log("Port :", PORT);
    console.log("Modèle :", MODEL);
    console.log("OpenAI : configuré");
    console.log("----------------------------------------");

});
