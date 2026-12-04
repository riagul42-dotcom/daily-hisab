const express = require('express');
const { pool } = require('../db');
const { authenticate, requireRole, canViewAll } = require('../auth');

const router = express.Router();
router.use(authenticate);

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function monthBounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  const start = `${ym}-01`;
  const next = new Date(y, m, 1);
  const end = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`;
  return { start, end };
}

function currentYm() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

router.get('/', async (req, res, next) => {
  try {
    const month = String(req.query.month || currentYm());
    const hasRange = Boolean(req.query.from || req.query.to);
    let start;
    let end;
    let responseMonth = month;

    if (hasRange) {
      const from = String(req.query.from || '');
      const to = String(req.query.to || '');
      if (!DATE_RE.test(from) || !DATE_RE.test(to)) return res.status(400).json({ error: 'তারিখ সঠিক নয়' });
      if (from > to) return res.status(400).json({ error: 'শুরুর তারিখ শেষ তারিখের পরে হতে পারে না' });
      start = from;
      const toDate = new Date(`${to}T00:00:00`);
      toDate.setDate(toDate.getDate() + 1);
      end = `${toDate.getFullYear()}-${String(toDate.getMonth() + 1).padStart(2, '0')}-${String(toDate.getDate()).padStart(2, '0')}`;
      responseMonth = to.slice(0, 7);
    } else {
      if (!MONTH_RE.test(month)) return res.status(400).json({ error: 'মাস সঠিক নয়' });
      const bounds = monthBounds(month);
      start = bounds.start;
      end = bounds.end;
      responseMonth = month;
    }

    const { rows: users } = await pool.query(
      "SELECT id, name, role FROM users WHERE status = 'active' ORDER BY name ASC"
    );
    const { rows: entries } = await pool.query(
      "SELECT user_id, to_char(entry_date, 'YYYY-MM-DD') AS entry_date FROM meal_entries WHERE entry_date >= $1 AND entry_date < $2 ORDER BY entry_date ASC",
      [start, end]
    );
    const { rows: expenseRows } = await pool.query(
      `SELECT coalesce(sum(total), 0)::float AS total
       FROM expenses
       WHERE expense_date >= $1 AND expense_date < $2`,
      [start, end]
    );
    const { rows: incomeRows } = await pool.query(
      `SELECT i.user_id, coalesce(sum(i.amount), 0)::float AS paid
       FROM incomes i
       WHERE i.income_date >= $1 AND i.income_date < $2
       GROUP BY i.user_id`,
      [start, end]
    );

    const byUser = new Map();
    for (const e of entries) {
      if (!byUser.has(e.user_id)) byUser.set(e.user_id, []);
      byUser.get(e.user_id).push(String(e.entry_date).slice(0, 10));
    }

    const totalExpense = Number(expenseRows[0]?.total || 0);
    const paidByUser = new Map(incomeRows.map((row) => [row.user_id, Number(row.paid || 0)]));
    const members = users.map((u) => {
      const dates = byUser.get(u.id) || [];
      return { id: u.id, name: u.name, role: u.role, days: dates.length, dates, paid: 0, due: 0 };
    });
    const totalDays = members.reduce((sum, m) => sum + m.days, 0);
    const rate = totalDays > 0 ? totalExpense / totalDays : 0;
    for (const m of members) {
      m.bill = m.days * rate;
      m.paid = paidByUser.get(m.id) || 0;
      m.due = Math.round((m.bill - m.paid) * 100) / 100;
    }

    const mine = members.find((m) => m.id === req.user.id);
    res.json({
      month: responseMonth,
      totalExpense,
      totalDays,
      rate,
      memberCount: members.length,
      members,
      myDays: mine ? mine.days : 0,
      myBill: mine ? mine.bill : 0,
      myPaid: mine ? mine.paid : 0,
      myDue: mine ? mine.due : 0,
      myDates: mine ? mine.dates : [],
      canManage: canViewAll(req.user),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/day', async (req, res, next) => {
  try {
    const date = String(req.body.date || '');
    const present = Boolean(req.body.present);
    if (!DATE_RE.test(date)) return res.status(400).json({ error: 'তারিখ সঠিক নয়' });

    let targetId = req.user.id;
    if (req.body.user_id !== undefined && Number(req.body.user_id) !== req.user.id) {
      if (!canViewAll(req.user)) {
        return res.status(403).json({ error: 'অন্যের মিল সম্পাদনার অনুমতি নেই' });
      }
      targetId = Number(req.body.user_id);
      if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'ভুল ব্যবহারকারী' });
      const { rows } = await pool.query('SELECT id FROM users WHERE id = $1', [targetId]);
      if (!rows[0]) return res.status(404).json({ error: 'ব্যবহারকারী পাওয়া যায়নি' });
    }

    if (present) {
      await pool.query(
        'INSERT INTO meal_entries (user_id, entry_date) VALUES ($1, $2) ON CONFLICT (user_id, entry_date) DO NOTHING',
        [targetId, date]
      );
    } else {
      await pool.query(
        'DELETE FROM meal_entries WHERE user_id = $1 AND entry_date = $2',
        [targetId, date]
      );
    }
    res.json({ ok: true, present, user_id: targetId, date });
  } catch (err) {
    next(err);
  }
});

router.post('/expense', requireRole('superadmin', 'manager'), async (req, res, next) => {
  try {
    const month = String(req.body.month || '');
    const total = Number(req.body.total);
    if (!MONTH_RE.test(month)) return res.status(400).json({ error: 'মাস সঠিক নয়' });
    if (!Number.isFinite(total) || total < 0 || total > 99999999) {
      return res.status(400).json({ error: 'টাকার পরিমাণ সঠিক নয়' });
    }
    const rounded = Math.round(total * 100) / 100;
    await pool.query(
      `INSERT INTO meal_months (ym, total_expense, updated_by, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (ym) DO UPDATE
       SET total_expense = EXCLUDED.total_expense,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
      [month, rounded, req.user.id]
    );
    res.json({ ok: true, month, totalExpense: rounded });
  } catch (err) {
    next(err);
  }
});

module.exports = router;