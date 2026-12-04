import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import StatCard from '../components/StatCard.jsx';
import { Icon } from '../components/Icons.jsx';
import { ROLE_LABELS } from '../constants.js';
import { bnDigits, fmtNum, fmtTK, fmtDate, monthLabel, todayISO } from '../format.js';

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
  const currentYear = new Date().getFullYear();
  const [mode, setMode] = useState('month');
  const [datePick, setDatePick] = useState(today);
  const [yearPick, setYearPick] = useState(String(currentYear));
  const [rangeFrom, setRangeFrom] = useState(`${currentYm}-01`);
  const [rangeTo, setRangeTo] = useState(today);
  const [month, setMonth] = useState(currentYm);
  const [data, setData] = useState(() => emptyData(currentYm));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(user?.id);
  const [busyDay, setBusyDay] = useState('');

  const canManage = data.canManage;

  const range = useMemo(() => {
    if (mode === 'day') return { from: datePick, to: datePick };
    if (mode === 'year') {
      return {
        from: `${yearPick}-01-01`,
        to: Number(yearPick) === currentYear ? today : `${yearPick}-12-31`,
      };
    }
    if (mode === 'range') {
      const [from, to] = rangeFrom <= rangeTo ? [rangeFrom, rangeTo] : [rangeTo, rangeFrom];
      return { from, to };
    }
    const [y, m] = month.split('-').map(Number);
    return {
      from: `${month}-01`,
      to: month === currentYm ? today : new Date(y, m, 0).toISOString().slice(0, 10),
    };
  }, [mode, datePick, yearPick, rangeFrom, rangeTo, month, currentYm, currentYear, today]);

  const periodLabel = mode === 'day'
    ? fmtDate(datePick)
    : mode === 'year'
      ? `${bnDigits(Number(yearPick))} সাল`
      : mode === 'range'
        ? `${fmtDate(range.from)} – ${fmtDate(range.to)}`
        : monthLabel(month);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const d = await api(`/meals?from=${range.from}&to=${range.to}`);
      setData(d);
    } catch (err) {
      setError(err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [range.from, range.to]);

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

  const editingOther = canManage && selectedMember.id !== user?.id;

  return (
    <div className="page">
      {error && <div className="alert error">{error}</div>}

      <div className="page-row">
        <div>
          <h2 className="welcome">মিল হিসাব</h2>
          <p className="muted">
            {periodLabel} · মোট {fmtNum(data.totalDays)} মিল · {bnDigits(data.memberCount)} জন সদস্য
          </p>
        </div>
        <div className="meal-range-controls">
          <div className="seg">
            {[['day', 'তারিখ'], ['month', 'মাস'], ['year', 'বছর'], ['range', 'সীমা']].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`seg-btn ${mode === value ? 'active' : ''}`}
                onClick={() => setMode(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {mode === 'day' && (
            <input type="date" value={datePick} max={today} onChange={(e) => setDatePick(e.target.value || today)} />
          )}
          {mode === 'month' && (
            <input type="month" value={month} max={currentYm} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          )}
          {mode === 'year' && (
            <input
              type="number"
              min={2000}
              max={currentYear}
              value={yearPick}
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value) && value) setYearPick(String(Math.min(currentYear, Math.max(2000, Math.round(value)))));
              }}
            />
          )}
          {mode === 'range' && (
            <>
              <input type="date" aria-label="শুরুর তারিখ" value={rangeFrom} max={today} onChange={(e) => setRangeFrom(e.target.value || `${currentYm}-01`)} />
              <span className="period-dash">–</span>
              <input type="date" aria-label="শেষের তারিখ" value={rangeTo} max={today} onChange={(e) => setRangeTo(e.target.value || today)} />
            </>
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
          label="নির্বাচিত সময়ের মোট খরচ"
          value={fmtTK(data.totalExpense)}
          hint="ড্যাশবোর্ডের মাসের খরচ"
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
          value={fmtTK(data.myDue)}
          hint={`মিল বিল ${fmtTK(data.myBill)} − জমা ${fmtTK(data.myPaid || 0)}`}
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
              <span className="muted"> · জমা {fmtTK(selectedMember.paid || 0)}</span>
            </div>
            <div className="meal-cal-bill">
              <span className="muted">মিলের টাকা</span>
              {fmtTK(selectedMember.due || 0)}
            </div>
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
                      <th className="right">জমা</th>
                      <th className="right">মিলের টাকা</th>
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
                          <span className="meal-paid-name">জমা {fmtTK(m.paid || 0)}</span>
                        </td>
                        <td className="right nowrap strong">{bnDigits(m.days)} দিন</td>
                        <td className="right nowrap strong meal-bill">{fmtTK(m.bill || 0)}</td>
                        <td className="right nowrap strong">{fmtTK(m.paid || 0)}</td>
                        <td className={`right nowrap strong ${m.due < 0 ? 'meal-credit' : 'meal-due'}`}>{fmtTK(m.due || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className="strong">মোট</td>
                      <td className="right strong">{bnDigits(data.totalDays)} দিন</td>
                      <td className="right strong">{fmtTK(data.totalExpense)}</td>
                      <td className="right strong">{fmtTK(data.members.reduce((sum, m) => sum + (m.paid || 0), 0))}</td>
                      <td className="right strong">{fmtTK(data.members.reduce((sum, m) => sum + (m.due || 0), 0))}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          <div className="meal-note">
            <Icon name="meal" size={18} />
            <span>মিলের টাকা শুধু হিসাব করে দেখানো হয় — অ্যাপের মাধ্যমে টাকা আদায় করা হয় না।</span>
          </div>
        </div>
      </div>
    </div>
  );
}