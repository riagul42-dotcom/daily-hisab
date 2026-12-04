import { Icon } from './Icons.jsx';

export default function StatCard({ label, value, hint, tone = 'green', icon = 'money', actionLabel, onAction }) {
  return (
    <div className={`stat-card tone-${tone}`}>
      <div className="stat-icon">
        <Icon name={icon} size={22} />
      </div>
      <div className="stat-body">
        <div className="stat-label">{label}</div>
        <div className="stat-value">{value}</div>
        {hint && <div className="stat-hint">{hint}</div>}
        {actionLabel && onAction && (
          <button type="button" className="stat-card-action" onClick={onAction}>
            {actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}
