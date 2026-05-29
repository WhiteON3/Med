const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware } = require("../middleware/auth");
const { requirePositiveInt, sendSafeError } = require("../utils/security");

router.use(authMiddleware);

function sendRouteError(res, err, fallback = "Ошибка сервера") {
  return sendSafeError(res, err, "Ошибка сервера", fallback);
}

function notificationSelect(whereSql = "", orderSql = "ORDER BY created_at DESC, id DESC") {
  return `
    SELECT
      id,
      user_id,
      title,
      message,
      type,
      is_read,
      entity_type,
      entity_id,
      to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at
    FROM notifications
    ${whereSql}
    ${orderSql}
  `;
}

function limitFromQuery(value, fallback = 50) {
  const number = Number(value || fallback);
  if (!Number.isInteger(number) || number <= 0) return fallback;
  return Math.min(number, 100);
}

router.get("/", async (req, res) => {
  try {
    const limit = limitFromQuery(req.query.limit);
    const unreadOnly = String(req.query.unread || "") === "true";
    const whereSql = unreadOnly
      ? "WHERE user_id = $1 AND is_read = false"
      : "WHERE user_id = $1";

    const result = await pool.query(
      `${notificationSelect(whereSql)} LIMIT $2`,
      [req.user.id, limit]
    );

    res.json(result.rows);
  } catch (err) {
    sendRouteError(res, err, "GET NOTIFICATIONS ERROR:");
  }
});

router.get("/unread", async (req, res) => {
  try {
    const limit = limitFromQuery(req.query.limit, 5);
    const [countResult, notificationsResult] = await Promise.all([
      pool.query(
        "SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND is_read = false",
        [req.user.id]
      ),
      pool.query(
        `${notificationSelect("WHERE user_id = $1 AND is_read = false")} LIMIT $2`,
        [req.user.id, limit]
      )
    ]);

    res.json({
      count: countResult.rows[0]?.count || 0,
      notifications: notificationsResult.rows
    });
  } catch (err) {
    sendRouteError(res, err, "GET UNREAD NOTIFICATIONS ERROR:");
  }
});

router.put("/read-all", async (req, res) => {
  try {
    const result = await pool.query(
      `
        UPDATE notifications
        SET is_read = true
        WHERE user_id = $1
          AND is_read = false
        RETURNING id
      `,
      [req.user.id]
    );

    res.json({
      message: "Все уведомления прочитаны",
      updated: result.rowCount
    });
  } catch (err) {
    sendRouteError(res, err, "READ ALL NOTIFICATIONS ERROR:");
  }
});

router.put("/:id/read", async (req, res) => {
  try {
    const id = requirePositiveInt(req.params.id, "Некорректное уведомление");
    const result = await pool.query(
      `
        UPDATE notifications
        SET is_read = true
        WHERE id = $1
          AND user_id = $2
        RETURNING
          id,
          user_id,
          title,
          message,
          type,
          is_read,
          entity_type,
          entity_id,
          to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at
      `,
      [id, req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ error: "Уведомление не найдено" });
    }

    res.json(result.rows[0]);
  } catch (err) {
    sendRouteError(res, err, "READ NOTIFICATION ERROR:");
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const id = requirePositiveInt(req.params.id, "Некорректное уведомление");
    const result = await pool.query(
      `
        DELETE FROM notifications
        WHERE id = $1
          AND user_id = $2
        RETURNING id
      `,
      [id, req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ error: "Уведомление не найдено" });
    }

    res.json({ message: "Удалено" });
  } catch (err) {
    sendRouteError(res, err, "DELETE NOTIFICATION ERROR:");
  }
});

module.exports = router;
