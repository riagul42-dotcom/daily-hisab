import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import StatCard from '../components/StatCard.jsx';
import { Icon } from '../components/Icons.jsx';
import { ROLE_LABELS } from '../constants.js';
import { bnDigits, fmtNum, fmtTK, monthLabel, todayISO } from '../format.js';

const WEEKDAYS = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহ', 'শুক্র', 'শনি'];

const emptyData = (month) => ({
  month,
  totalExpense: 0,
  totalDays: 0,
  rate: 0,
  memberCount: 0,
  members: [],
  myDays: 0,
  myBill: 0,
  myDates: [],
  canManage: false,
});

export default function Meals() {
  const { user } = useAuth();
  const currentYm = todayISO().slice(0, 7);
  const today = todayISO();
  const [month, setMonth] = useState(currentYm);
  const [data, setData] = useState(() => emptyData(currentYm));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(user?.id);
  const [expenseInput, setExpenseInput] = useState('');
  const [savingExpense, setSavingExpense] = useState(false);
  const [busyDay, setBusyDay] = useState('');

  const canManage = data.canManage;

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const d = await api(`/meals?month=${month}`);
      setData(d);
      setExpenseInput(d.totalExpense ? String(d.totalExpense) : '');
    } catch (err) {
      setError(err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const bump = () => {
      if (document.visibilityState === 'visible') load(true);
    };
    document.addEventListener('visibilitychange', bump);
    window.addEventListener('focus', bump);
    return () => {
      document.removeEventListener('visibilitychange', bump);
      window.removeEventListener('focus', bump);
    };
  }, [load]);

  const shiftMonth = (delta) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  const selectedMember = useMemo(
    () => data.members.find((m) => m.id === selectedId)
      || data.members.find((m) => m.id === user?.id)
      || { id: user?.id, name: user?.name || 'আমি', role: user?.role, days: 0, dates: [], bill: 0 },
    [data.members, selectedId, user]
  );

  const calendar = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    const firstWeekday = new Date(y, m - 1, 1).getDay();
    const daysInMonth = new Date(y, m, 0).getDate();
    const present = new Set(selectedMember.dates || []);
    const cells = [];
    for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = `${month}-${String(day).padStart(2, '0')}`;
      cells.push({ day, iso, on: present.has(iso), future: iso > today });
    }
    return cells;
  }, [month, selectedMember.dates, today]);

  const toggleDay = async (cell) => {
    if (!cell || cell.future || busyDay) return;
    const present = !cell.on;
    const memberId = selectedMember.id;
    setBusyDay(cell.iso);
    setData((d) => ({
      ...d,
      members: d.members.map((m) => (m.id === memberId
        ? {
          ...m,
          days: present ? m.days + 1 : Math.max(0, m.days - 1),
          dates: present
            ? [...m.dates, cell.iso].sort()
            : m.dates.filter((x) => x !== cell.iso),
        }
        : m)),
    }));
    try {
      await api('/meals/day', {
        method: 'POST',
        body: JSON.stringify({ date: cell.iso, present, user_id: memberId }),
      });
      await load(true);
    } catch (err) {
      setError(err.message);
      await load(true);
    } finally {
      setBusyDay('');
    }
  };

  const saveExpense = async (e) => {
    e.preventDefault();
    const total = Number(expenseInput);
    if (!Number.isFinite(total) || total < 0) {
      setError('টাকার পরিমাণ সঠিকভাবে দিন');
      return;
    }
    setSavingExpense(true);
    setError('');
    try {
      await api('/meals/expense', {
        method: 'POST',
        body: JSON.stringify({ month, total }),
      });
      await load(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingExpense(false);
    }
  };

  const editingOther = canManage && selectedMember.id !== user?.id;

  return (
    <div className="page">
      {error && <div className="alert error">{error}</div>}

      <div className="page-row">
        <div>
          <h2 className="welcome">মিল হিসাব</h2>
          <p className="muted">
            {monthLabel(month)} · মোট {fmtNum(data.totalDays)} মিল · {bnDigits(data.memberCount)} জন সদস্য
          </p>
        </div>
        <div className="meal-month-nav">
          <button className="icon-btn" onClick={() => shiftMonth(-1)} title="আগের মাস" aria-label="আগের মাস">
            <Icon name="back" />
          </button>
          <label className="meal-month-picker">
            <Icon name="calendar" size={17} />
            <input
              type="month"
              value={month}
              max={currentYm}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
            />
          </label>
          <button className="icon-btn meal-next" onClick={() => shiftMonth(1)} disabled={month >= currentYm} title="পরের মাস" aria-label="পরের মাস">
            <Icon name="back" />
          </button>
          {month !== currentYm && (
            <button className="btn ghost sm" onClick={() => setMonth(currentYm)}>এই মাস</button>
          )}
        </div>
      </div>

      <div className="stat-grid">
        <StatCard
          label="মোট মিল"
          value={`${fmtNum(data.totalDays)} দিন`}
          hint={`${bnDigits(data.memberCount)} জন সদস্যের সমষ্টি`}
          icon="meal"
          tone="green"
        />
        <StatCard
          label="মাসের মোট খরচ"
          value={fmtTK(data.totalExpense)}
          hint={canManage ? 'নিচে খরচ নির্ধারণ করুন' : 'অ্যাডমিন নির্ধারণ করেন'}
          icon="money"
          tone="amber"
        />
        <StatCard
          label="মিল রেট"
          value={fmtTK(data.rate)}
          hint="প্রতি মিল (১ দিন)"
          icon="chart"
          tone="teal"
        />
        <StatCard
          label="আপনার মিলের টাকা"
          value={fmtTK(data.myBill)}
          hint={`${bnDigits(data.myDays)} দিন মিল করেছেন`}
          icon="user"
          tone="blue"
        />
      </div>

      <div className="meal-grid">
        <div className="card meal-cal-card">
          <div className="card-head">
            <h3>মিল ক্যালেন্ডার</h3>
            {canManage ? (
              <label className="meal-member-select">
                <span>সদস্য</span>
                <select value={selectedMember.id} onChange={(e) => setSelectedId(Number(e.target.value))}>
                  {data.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id === user?.id ? `${m.name} (আমি)` : m.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="chip">{selectedMember.name}</span>
            )}
          </div>

          <div className="meal-cal-summary">
            <div>
              <strong>{selectedMember.name}</strong>
              <span className="muted"> · {bnDigits(selectedMember.days)} দিন মিল</span>
            </div>
            <div className="meal-cal-bill">{fmtTK(selectedMember.bill || 0)}</div>
          </div>

          {loading ? (
            <div className="empty">লোড হচ্ছে…</div>
          ) : (
            <>
              <div className="meal-weekdays">
                {WEEKDAYS.map((w) => <span key={w}>{w}</span>)}
              </div>
              <div className="meal-cal">
                {calendar.map((cell, i) => (cell === null
                  ? <span key={`b${i}`} className="meal-cell blank" />
                  : (
                    <button
                      key={cell.iso}
                      type="button"
                      className={`meal-cell ${cell.on ? 'on' : ''} ${cell.iso === today ? 'today' : ''} ${cell.future ? 'future' : ''} ${busyDay === cell.iso ? 'busy' : ''}`}
                      disabled={cell.future}
                      onClick={() => toggleDay(cell)}
                      title={cell.future ? 'ভবিষ্যতের তারিখ' : (cell.on ? 'মিল করেছেন — বাদ দিতে চাপুন' : 'মিল করেননি — যোগ করতে চাপুন')}
                    >
                      <span className="meal-day">{bnDigits(cell.day)}</span>
                      {cell.on && <Icon name="check" size={13} />}
                    </button>
                  )))}
              </div>
              <div className="meal-legend">
                <span><i className="dot on" /> মিল করেছেন</span>
                <span><i className="dot off" /> মিল করেননি</span>
                <span className="muted">দিনে চাপ দিয়ে মিল যোগ/বাদ দিন</span>
              </div>
            </>
          )}
          {editingOther && (
            <div className="meal-editing-note">আপনি <strong>{selectedMember.name}</strong>-এর মিল সম্পাদনা করছেন।</div>
          )}
        </div>

        <div className="meal-side">
          <div className="card">
            <div className="card-head">
              <h3>সদস্যদের মিল ও বিল</h3>
              <span className="muted meal-rate-hint">রেট {fmtTK(data.rate)}</span>
            </div>
            {loading ? (
              <div className="empty">লোড হচ্ছে…</div>
            ) : data.members.length === 0 ? (
              <div className="empty">কোনো সদস্য নেই</div>
            ) : (
              <div className="table-wrap">
                <table className="meal-table">
                  <thead>
                    <tr>
                      <th>সদস্য</th>
                      <th className="right">মিল</th>
                      <th className="right">বিল</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.members.map((m) => (
                      <tr
                        key={m.id}
                        className={`${m.id === user?.id ? 'me' : ''} ${canManage ? 'pick' : ''} ${m.id === selectedMember.id ? 'selected' : ''}`}
                        onClick={canManage ? () => setSelectedId(m.id) : undefined}
                        title={canManage ? 'ক্যালেন্ডারে দেখতে চাপুন' : undefined}
                      >
                        <td>
                          <span className="meal-name">{m.name}</span>
                          <span className="badge role">{ROLE_LABELS[m.role] || ''}</span>
                          {m.id === user?.id && <span className="meal-you">আমি</span>}
                        </td>
                        <td className="right nowrap strong">{bnDigits(m.days)} দিন</td>
                        <td className="right nowrap strong meal-bill">{fmtTK(m.bill || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className="strong">মোট</td>
                      <td className="right strong">{bnDigits(data.totalDays)} দিন</td>
                      <td className="right strong">{fmtTK(data.totalExpense)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {canManage && (
            <div className="card meal-expense-card">
              <div className="card-head">
                <h3>মাসের মোট খরচ</h3>
                <Icon name="money" size={18} />
              </div>
              <form className="meal-expense-form" onSubmit={saveExpense}>
                <label className="field">
                  <span>{monthLabel(month)}-এর মোট মিল খরচ (৳)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={expenseInput}
                    onChange={(e) => setExpenseInput(e.target.value)}
                    placeholder="০.০০"
                  />
                </label>
                <button className="btn primary" disabled={savingExpense}>
                  {savingExpense ? 'সংরক্ষণ হচ্ছে…' : 'খরচ সংরক্ষণ করুন'}
                </button>
              </form>
              <p className="muted meal-formula">মিল রেট = মোট খরচ ÷ মোট মিল। বিল = নিজের মিল × রেট।</p>
            </div>
          )}

          <div className="meal-note">
            <Icon name="meal" size={18} />
            <span>মিলের টাকা শুধু হিসাব করে দেখানো হয় — অ্যাপের মাধ্যমে টাকা আদায় করা হয় না।</span>
          </div>
        </div>
      </div>
    </div>
  );
}