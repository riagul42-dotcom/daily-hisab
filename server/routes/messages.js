const express = require('express');
const { pool } = require('../db');
const { authenticate } = require('../auth');

const router = express.Router();
router.use(authenticate);

const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,/;

function parsePhoto(value) {
  if (value === undefined || value === null || value === '') return null;
  const photo = String(value);
  if (!PHOTO_RE.test(photo) || photo.length > 1600000) {
    const err = new Error('ছবিটি সঠিক নয় বা খুব বড় (সর্বোচ্চ ~১ মেগাবাইট)');
    err.status = 400;
    throw err;
  }
  return photo;
}

async function attachReactions(rows, isGroup, userId) {
  if (rows.length === 0) return rows;
  const ids = rows.map((r) => r.id);
  const { rows: reactions } = await pool.query(
    `SELECT message_id, emoji, count(*)::int AS cnt, bool_or(user_id = $2) AS mine
     FROM message_reactions
     WHERE is_group = $1 AND message_id = ANY($3::int[])
     GROUP BY message_id, emoji
     ORDER BY min(id)`,
    [isGroup, userId, ids]
  );
  const byMessage = new Map();
  for (const r of reactions) {
    if (!byMessage.has(r.message_id)) byMessage.set(r.message_id, []);
    byMessage.get(r.message_id).push({ emoji: r.emoji, count: r.cnt, mine: r.mine });
  }
  return rows.map((r) => ({ ...r, reactions: byMessage.get(r.id) || [] }));
}

async function reactionsFor(messageId, isGroup, userId) {
  const { rows } = await pool.query(
    `SELECT emoji, count(*)::int AS cnt, bool_or(user_id = $2) AS mine
     FROM message_reactions
     WHERE is_group = $1 AND message_id = $3
     GROUP BY emoji
     ORDER BY min(id)`,
    [isGroup, userId, messageId]
  );
  return rows.map((r) => ({ emoji: r.emoji, count: r.cnt, mine: r.mine }));
}

router.get('/contacts', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.name, u.role,
              lm.body AS last_body,
              lm.created_at AS last_at,
              lm.sender_id AS last_sender_id,
              lm.has_photo AS last_has_photo,
              COALESCE(un.cnt, 0)::int AS unread
       FROM users u
       LEFT JOIN LATERAL (
         SELECT m.body, m.created_at, m.sender_id, (m.photo_data IS NOT NULL) AS has_photo
         FROM messages m
         WHERE (m.sender_id = u.id AND m.recipient_id = $1)
            OR (m.sender_id = $1 AND m.recipient_id = u.id)
         ORDER BY m.created_at DESC, m.id DESC
         LIMIT 1
       ) lm ON true
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS cnt
         FROM messages m
         WHERE m.sender_id = u.id AND m.recipient_id = $1 AND m.read_at IS NULL
       ) un ON true
       WHERE u.id <> $1 AND u.status = 'active'
       ORDER BY lm.created_at DESC NULLS LAST, u.name ASC`,
      [req.user.id]
    );

    const { rows: lastGroup } = await pool.query(
      `SELECT g.body AS last_body, g.created_at AS last_at,
              g.sender_id AS last_sender_id, u.name AS last_sender_name,
              (g.photo_data IS NOT NULL) AS last_has_photo
       FROM group_messages g
       JOIN users u ON u.id = g.sender_id
       ORDER BY g.id DESC
       LIMIT 1`
    );
    const { rows: groupUnread } = await pool.query(
      `SELECT count(*)::int AS unread
       FROM group_messages g
       WHERE g.sender_id <> $1
         AND g.id > COALESCE(
           (SELECT last_read_id FROM group_reads WHERE user_id = $1), 0)`,
      [req.user.id]
    );
    const group = { ...(lastGroup[0] || {}), unread: groupUnread[0].unread };

    res.json({ contacts: rows, group });
  } catch (err) {
    next(err);
  }
});

router.get('/unread', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         (SELECT count(*)::int FROM messages WHERE recipient_id = $1 AND read_at IS NULL) AS direct,
         (SELECT count(*)::int FROM group_messages g
          WHERE g.sender_id <> $1
            AND g.id > COALESCE(
              (SELECT last_read_id FROM group_reads WHERE user_id = $1), 0)) AS grp`,
      [req.user.id]
    );
    const { direct, grp } = rows[0];
    res.json({ unread: direct, group: grp, total: direct + grp });
  } catch (err) {
    next(err);
  }
});

router.get('/group', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT g.id, g.sender_id, g.body, g.created_at,
              (g.photo_data IS NOT NULL) AS has_photo, u.name AS sender_name
       FROM (
         SELECT id, sender_id, body, created_at, photo_data
         FROM group_messages
         ORDER BY id DESC
         LIMIT 100
       ) g
       JOIN users u ON u.id = g.sender_id
       ORDER BY g.id ASC`
    );

    await pool.query(
      `INSERT INTO group_reads (user_id, last_read_id)
       VALUES ($1, COALESCE((SELECT max(id) FROM group_messages), 0))
       ON CONFLICT (user_id) DO UPDATE SET last_read_id = EXCLUDED.last_read_id
       WHERE group_reads.last_read_id < EXCLUDED.last_read_id`,
      [req.user.id]
    );

    res.json({ messages: await attachReactions(rows, true, req.user.id) });
  } catch (err) {
    next(err);
  }
});

router.post('/group', async (req, res, next) => {
  try {
    const body = String(req.body.body || '').trim();
    const photo = parsePhoto(req.body.photo);
    if (!body && !photo) return res.status(400).json({ error: 'বার্তা লিখুন' });
    if (body.length > 2000) {
      return res.status(400).json({ error: 'বার্তা ২০০০ অক্ষরের মধ্যে দিন' });
    }

    const { rows } = await pool.query(
      `INSERT INTO group_messages (sender_id, body, photo_data)
       VALUES ($1, $2, $3)
       RETURNING id, sender_id, body, created_at, (photo_data IS NOT NULL) AS has_photo`,
      [req.user.id, body, photo]
    );
    res.status(201).json({
      message: { ...rows[0], sender_name: req.user.name, reactions: [] },
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

router.get('/group/photo/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'ভুল আইডি' });
    const { rows } = await pool.query('SELECT photo_data FROM group_messages WHERE id = $1', [id]);
    if (!rows[0] || !rows[0].photo_data) return res.status(404).json({ error: 'ছবি পাওয়া যায়নি' });
    const mime = rows[0].photo_data.slice(5, rows[0].photo_data.indexOf(';'));
    const buffer = Buffer.from(rows[0].photo_data.split(',')[1], 'base64');
    res.set('Content-Type', mime).set('Cache-Control', 'private, max-age=86400').send(buffer);
  } catch (err) {
    next(err);
  }
});

router.post('/group/:id/react', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const emoji = String(req.body.emoji || '');
    if (!Number.isInteger(id) || !REACTION_EMOJIS.includes(emoji)) {
      return res.status(400).json({ error: 'সঠিক ইমোজি দিন' });
    }
    const { rows: msg } = await pool.query('SELECT id FROM group_messages WHERE id = $1', [id]);
    if (!msg[0]) return res.status(404).json({ error: 'বার্তা পাওয়া যায়নি' });

    const { rows: existing } = await pool.query(
      'SELECT emoji FROM message_reactions WHERE message_id = $1 AND is_group = true AND user_id = $2',
      [id, req.user.id]
    );
    if (existing[0] && existing[0].emoji === emoji) {
      await pool.query(
        'DELETE FROM message_reactions WHERE message_id = $1 AND is_group = true AND user_id = $2',
        [id, req.user.id]
      );
    } else {
      await pool.query(
        `INSERT INTO message_reactions (message_id, is_group, user_id, emoji)
         VALUES ($1, true, $2, $3)
         ON CONFLICT (message_id, is_group, user_id) DO UPDATE SET emoji = EXCLUDED.emoji`,
        [id, req.user.id, emoji]
      );
    }
    res.json({ reactions: await reactionsFor(id, true, req.user.id) });
  } catch (err) {
    next(err);
  }
});

router.get('/photo/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'ভুল আইডি' });
    const { rows } = await pool.query(
      'SELECT photo_data FROM messages WHERE id = $1 AND (sender_id = $2 OR recipient_id = $2)',
      [id, req.user.id]
    );
    if (!rows[0] || !rows[0].photo_data) return res.status(404).json({ error: 'ছবি পাওয়া যায়নি' });
    const mime = rows[0].photo_data.slice(5, rows[0].photo_data.indexOf(';'));
    const buffer = Buffer.from(rows[0].photo_data.split(',')[1], 'base64');
    res.set('Content-Type', mime).set('Cache-Control', 'private, max-age=86400').send(buffer);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/react', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const emoji = String(req.body.emoji || '');
    if (!Number.isInteger(id) || !REACTION_EMOJIS.includes(emoji)) {
      return res.status(400).json({ error: 'সঠিক ইমোজি দিন' });
    }
    const { rows: msg } = await pool.query(
      'SELECT id FROM messages WHERE id = $1 AND (sender_id = $2 OR recipient_id = $2)',
      [id, req.user.id]
    );
    if (!msg[0]) return res.status(404).json({ error: 'বার্তা পাওয়া যায়নি' });

    const { rows: existing } = await pool.query(
      'SELECT emoji FROM message_reactions WHERE message_id = $1 AND is_group = false AND user_id = $2',
      [id, req.user.id]
    );
    if (existing[0] && existing[0].emoji === emoji) {
      await pool.query(
        'DELETE FROM message_reactions WHERE message_id = $1 AND is_group = false AND user_id = $2',
        [id, req.user.id]
      );
    } else {
      await pool.query(
        `INSERT INTO message_reactions (message_id, is_group, user_id, emoji)
         VALUES ($1, false, $2, $3)
         ON CONFLICT (message_id, is_group, user_id) DO UPDATE SET emoji = EXCLUDED.emoji`,
        [id, req.user.id, emoji]
      );
    }
    res.json({ reactions: await reactionsFor(id, false, req.user.id) });
  } catch (err) {
    next(err);
  }
});

router.get('/:userId', async (req, res, next) => {
  try {
    const otherId = Number(req.params.userId);
    if (!Number.isInteger(otherId)) return res.status(400).json({ error: 'ভুল ব্যবহারকারী' });
    const { rows: users } = await pool.query(
      "SELECT id, name FROM users WHERE id = $1 AND status = 'active'",
      [otherId]
    );
    if (!users[0]) return res.status(404).json({ error: 'ব্যবহারকারী পাওয়া যায়নি' });

    const { rows } = await pool.query(
      `SELECT id, sender_id, recipient_id, body, created_at, read_at,
              (photo_data IS NOT NULL) AS has_photo
       FROM (
         SELECT id, sender_id, recipient_id, body, created_at, read_at, photo_data
         FROM messages
         WHERE (sender_id = $1 AND recipient_id = $2)
            OR (sender_id = $2 AND recipient_id = $1)
         ORDER BY id DESC
         LIMIT 100
       ) recent
       ORDER BY id ASC`,
      [req.user.id, otherId]
    );

    await pool.query(
      `UPDATE messages SET read_at = now()
       WHERE sender_id = $1 AND recipient_id = $2 AND read_at IS NULL`,
      [otherId, req.user.id]
    );

    res.json({ contact: users[0], messages: await attachReactions(rows, false, req.user.id) });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const recipientId = Number(req.body.recipient_id);
    const body = String(req.body.body || '').trim();
    const photo = parsePhoto(req.body.photo);
    if (!Number.isInteger(recipientId) || recipientId === req.user.id) {
      return res.status(400).json({ error: 'প্রাপক সঠিক নয়' });
    }
    if (!body && !photo) return res.status(400).json({ error: 'বার্তা লিখুন' });
    if (body.length > 2000) {
      return res.status(400).json({ error: 'বার্তা ২০০০ অক্ষরের মধ্যে দিন' });
    }

    const { rows: users } = await pool.query(
      "SELECT id FROM users WHERE id = $1 AND status = 'active'",
      [recipientId]
    );
    if (!users[0]) return res.status(404).json({ error: 'ব্যবহারকারী পাওয়া যায়নি' });

    const { rows } = await pool.query(
      `INSERT INTO messages (sender_id, recipient_id, body, photo_data)
       VALUES ($1, $2, $3, $4)
       RETURNING id, sender_id, recipient_id, body, created_at, read_at,
                 (photo_data IS NOT NULL) AS has_photo`,
      [req.user.id, recipientId, body, photo]
    );
    res.status(201).json({ message: { ...rows[0], reactions: [] } });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

router.delete('/group/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'ভুল আইডি' });
    const { rowCount } = await pool.query(
      'DELETE FROM group_messages WHERE id = $1 AND sender_id = $2',
      [id, req.user.id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: 'বার্তা পাওয়া যায়নি বা মুছে ফেলার অনুমতি নেই' });
    }
    await pool.query(
      'DELETE FROM message_reactions WHERE message_id = $1 AND is_group = true',
      [id]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'ভুল আইডি' });
    const { rowCount } = await pool.query(
      'DELETE FROM messages WHERE id = $1 AND sender_id = $2',
      [id, req.user.id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: 'বার্তা পাওয়া যায়নি বা মুছে ফেলার অনুমতি নেই' });
    }
    await pool.query(
      'DELETE FROM message_reactions WHERE message_id = $1 AND is_group = false',
      [id]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;