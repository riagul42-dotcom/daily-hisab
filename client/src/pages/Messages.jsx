import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Icon } from '../components/Icons.jsx';
import { ROLE_LABELS } from '../constants.js';
import { bnDigits, fmtDate, fmtDateTime, toISO } from '../format.js';
import { playPing, soundEnabled, setSoundEnabled } from '../sound.js';

const EMOJIS = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎',
  '🤔', '😅', '😉', '🙂', '😢', '😭', '😡', '😴',
  '👍', '👎', '👏', '🙏', '💪', '🤝', '✌️', '👋',
  '❤️', '💚', '💔', '🔥', '⭐', '🎉', '✅', '❌',
  '💰', '🛒', '📦', '📞', '🏠', '🚗', '☀️', '🌙',
  '☕', '🍚', '🥦', '🐟', '🍗', '🥚', '🧾', '📊',
];

const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1280;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      let quality = 0.85;
      let out = canvas.toDataURL('image/jpeg', quality);
      while (out.length > 1200000 && quality > 0.4) {
        quality -= 0.15;
        out = canvas.toDataURL('image/jpeg', quality);
      }
      resolve(out);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('ছবিটি পড়া যায়নি — JPG/PNG ছবি দিন'));
    };
    img.src = url;
  });
}

function lastActivity(contact) {
  if (!contact.last_at) return 'কোনো বার্তা নেই';
  const prefix = contact.last_sender_id === contact.id ? '' : 'আপনি: ';
  const text = contact.last_body || (contact.last_has_photo ? '📷 ছবি' : '');
  return `${prefix}${text}`;
}

function lastTime(contact) {
  if (!contact.last_at) return '';
  const iso = toISO(new Date(contact.last_at));
  return iso === toISO(new Date()) ? '' : fmtDate(iso);
}

const GROUP_CHAT = { id: 'group', name: 'সবার গ্রুপ', isGroup: true };

export default function Messages() {
  const { user } = useAuth();
  const [contacts, setContacts] = useState([]);
  const [group, setGroup] = useState({ unread: 0 });
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [loadingContacts, setLoadingContacts] = useState(true);
  const [sending, setSending] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [soundOn, setSoundOn] = useState(soundEnabled());
  const [reactFor, setReactFor] = useState(null);
  const [pendingPhoto, setPendingPhoto] = useState(null);
  const [photoView, setPhotoView] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const bottomRef = useRef(null);
  const lastSeenRef = useRef(0);
  const emojiRef = useRef(null);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const pressTimer = useRef(null);

  useEffect(() => {
    if (reactFor === null) return undefined;
    const close = (e) => {
      if (!e.target.closest('.react-bar') && !e.target.closest('.chat-msg')) setReactFor(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [reactFor]);

  useEffect(() => {
    if (!showEmoji) return undefined;
    const close = (e) => {
      if (emojiRef.current && !emojiRef.current.contains(e.target)) setShowEmoji(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [showEmoji]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const data = await api('/messages/contacts');
        if (!alive) return;
        setContacts(data.contacts);
        setGroup(data.group || { unread: 0 });
        setSelected((prev) => {
          if (!prev || prev.isGroup) return prev;
          return data.contacts.find((c) => c.id === prev.id) || prev;
        });
      } catch (err) {
        if (alive) setError(err.message);
      } finally {
        if (alive) setLoadingContacts(false);
      }
    };
    load();
    const timer = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!selected) {
      setMessages([]);
      return undefined;
    }
    let alive = true;
    lastSeenRef.current = 0;
    const load = async () => {
      try {
        const data = selected.isGroup
          ? await api('/messages/group')
          : await api(`/messages/${selected.id}`);
        if (!alive) return;
        setMessages(data.messages);
        const last = data.messages[data.messages.length - 1];
        if (last) {
          if (
            lastSeenRef.current !== 0 &&
            last.id > lastSeenRef.current &&
            last.sender_id !== user?.id
          ) {
            playPing();
          }
          lastSeenRef.current = Math.max(lastSeenRef.current, last.id);
        }
        if (selected.isGroup) {
          setGroup((prev) => (prev.unread ? { ...prev, unread: 0 } : prev));
        }
      } catch (err) {
        if (alive) setError(err.message);
      }
    };
    load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [selected?.id]);

  useEffect(() => {
    if (bottomRef.current) bottomRef.current.scrollIntoView({ block: 'end' });
  }, [messages.length, selected?.id]);

  const openThread = (contact) => {
    setError('');
    setSelected(contact);
    if (contact.isGroup) {
      setGroup((prev) => ({ ...prev, unread: 0 }));
    } else {
      setContacts((list) => list.map((c) => (c.id === contact.id ? { ...c, unread: 0 } : c)));
    }
  };

  const send = async (e) => {
    e.preventDefault();
    const body = draft.trim();
    if ((!body && !pendingPhoto) || !selected || sending) return;
    setSending(true);
    setError('');
    try {
      const payload = selected.isGroup ? { body } : { recipient_id: selected.id, body };
      if (pendingPhoto) payload.photo = pendingPhoto;
      await api(selected.isGroup ? '/messages/group' : '/messages', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setDraft('');
      setPendingPhoto(null);
      const data = selected.isGroup
        ? await api('/messages/group')
        : await api(`/messages/${selected.id}`);
      setMessages(data.messages);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  const pickPhoto = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setPhotoBusy(true);
    setError('');
    try {
      setPendingPhoto(await compressImage(file));
    } catch (err) {
      setError(err.message);
    } finally {
      setPhotoBusy(false);
    }
  };

  const react = async (m, emoji) => {
    setReactFor(null);
    try {
      const data = await api(
        selected.isGroup ? `/messages/group/${m.id}/react` : `/messages/${m.id}/react`,
        { method: 'POST', body: JSON.stringify({ emoji }) }
      );
      setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, reactions: data.reactions } : x)));
    } catch (err) {
      setError(err.message);
    }
  };

  const startPress = (m) => {
    clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => setReactFor(m.id), 450);
  };
  const cancelPress = () => clearTimeout(pressTimer.current);

  const removeMessage = async (m) => {
    if (!window.confirm('এই বার্তাটি সবার জন্য মুছে ফেলবেন? কেউ আর দেখতে পাবে না।')) return;
    try {
      await api(selected.isGroup ? `/messages/group/${m.id}` : `/messages/${m.id}`, {
        method: 'DELETE',
      });
      setMessages((list) => list.filter((x) => x.id !== m.id));
    } catch (err) {
      setError(err.message);
    }
  };

  const addEmoji = (emoji) => {
    setDraft((d) => (d + emoji).slice(0, 2000));
    inputRef.current?.focus();
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    setSoundEnabled(next);
    if (next) playPing();
  };

  return (
    <div className="page">
      {error && <div className="alert error">{error}</div>}

      <div className="page-row">
        <div>
          <h2 className="welcome">মেসেঞ্জার</h2>
          <p className="muted">সবার গ্রুপ চ্যাট ও সরাসরি বার্তা</p>
        </div>
        <button
          type="button"
          className={`icon-btn sound-toggle ${soundOn ? 'on' : ''}`}
          onClick={toggleSound}
          title={soundOn ? 'সাউন্ড বন্ধ করুন' : 'সাউন্ড চালু করুন'}
          aria-label={soundOn ? 'সাউন্ড বন্ধ করুন' : 'সাউন্ড চালু করুন'}
        >
          <Icon name={soundOn ? 'volume' : 'mute'} />
        </button>
      </div>

      <div className={`chat-shell ${selected ? 'has-thread' : ''}`}>
        <aside className="chat-card chat-people">
          <div className="chat-people-head">সবাই ({bnDigits(contacts.length)})</div>
          <div className="chat-people-list">
            <button
              type="button"
              className={`chat-person group ${selected?.id === GROUP_CHAT.id ? 'active' : ''}`}
              onClick={() => openThread(GROUP_CHAT)}
            >
              <span className="avatar sm">স</span>
              <span className="chat-person-body">
                <span className="chat-person-top">
                  <span className="chat-person-name">সবার গ্রুপ</span>
                  {group.unread > 0 && <span className="chat-unread">{bnDigits(group.unread)}</span>}
                </span>
                <span className="chat-person-last">
                  {group.last_at
                    ? `${group.last_sender_id === user?.id ? 'আপনি' : group.last_sender_name}: ${group.last_body || (group.last_has_photo ? '📷 ছবি' : '')}`
                    : 'সব অ্যাকাউন্ট একসাথে কথা বলুন'}
                </span>
              </span>
            </button>
            {loadingContacts ? (
              <div className="chat-empty">লোড হচ্ছে…</div>
            ) : contacts.length === 0 ? (
              <div className="chat-empty">আর কোনো ব্যবহারকারী নেই</div>
            ) : (
              contacts.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`chat-person ${selected?.id === c.id ? 'active' : ''}`}
                  onClick={() => openThread(c)}
                >
                  <span className="avatar sm">{c.name.slice(0, 1)}</span>
                  <span className="chat-person-body">
                    <span className="chat-person-top">
                      <span className="chat-person-name">{c.name}</span>
                      {c.unread > 0 && <span className="chat-unread">{bnDigits(c.unread)}</span>}
                    </span>
                    <span className="chat-person-last">
                      {lastActivity(c)}
                      {lastTime(c) && <span className="chat-person-date"> · {lastTime(c)}</span>}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </aside>

        <section className="chat-card chat-thread">
          {selected ? (
            <>
              <div className="chat-thread-head">
                <button
                  type="button"
                  className="icon-btn chat-back"
                  onClick={() => setSelected(null)}
                  aria-label="ফিরে যান"
                >
                  <Icon name="back" />
                </button>
                <span className="avatar sm">
                  {selected.isGroup ? 'স' : selected.name.slice(0, 1)}
                </span>
                <div className="chat-thread-meta">
                  <div className="chat-thread-title">{selected.name}</div>
                  <div className="chat-thread-sub">
                    {selected.isGroup
                      ? `${bnDigits(contacts.length + 1)} জন সদস্য`
                      : ROLE_LABELS[selected.role] || ''}
                  </div>
                </div>
              </div>

              <div className="chat-messages">
                {messages.length === 0 ? (
                  <div className="chat-empty">এখনো কোনো বার্তা নেই — শুরু করুন</div>
                ) : (
                  messages.map((m, index) => {
                    const day = toISO(new Date(m.created_at));
                    const prevDay = index > 0 ? toISO(new Date(messages[index - 1].created_at)) : null;
                    return (
                      <div key={m.id} className="chat-msg-group">
                        {day !== prevDay && <div className="chat-date">{fmtDate(day)}</div>}
                        <div
                          className={`chat-msg-row ${m.sender_id === user?.id ? 'mine' : 'theirs'}`}
                        >
                          {m.sender_id === user?.id && (
                            <button
                              type="button"
                              className="chat-del"
                              onClick={() => removeMessage(m)}
                              title="সবার জন্য মুছুন"
                              aria-label="সবার জন্য মুছুন"
                            >
                              <Icon name="trash" size={14} />
                            </button>
                          )}
                          <div className="chat-bubble-wrap">
                            {reactFor === m.id && (
                              <div className="react-bar">
                                {REACTIONS.map((emoji) => (
                                  <button key={emoji} type="button" onClick={() => react(m, emoji)}>
                                    {emoji}
                                  </button>
                                ))}
                              </div>
                            )}
                            <div
                              className={`chat-msg ${m.sender_id === user?.id ? 'mine' : 'theirs'} ${m.has_photo ? 'has-photo' : ''}`}
                              onPointerDown={() => startPress(m)}
                              onPointerUp={cancelPress}
                              onPointerLeave={cancelPress}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                setReactFor(m.id);
                              }}
                            >
                              {selected.isGroup && m.sender_id !== user?.id && (
                                <div className="chat-msg-sender">{m.sender_name}</div>
                              )}
                              {m.has_photo && (
                                <img
                                  className="chat-photo"
                                  src={selected.isGroup ? `/api/messages/group/photo/${m.id}` : `/api/messages/photo/${m.id}`}
                                  alt="পাঠানো ছবি"
                                  onClick={() => setPhotoView(selected.isGroup ? `/api/messages/group/photo/${m.id}` : `/api/messages/photo/${m.id}`)}
                                />
                              )}
                              {m.body}
                              <div className="chat-msg-time">{fmtDateTime(m.created_at).split(', ')[1]}</div>
                            </div>
                            {m.reactions && m.reactions.length > 0 && (
                              <div className="react-pills">
                                {m.reactions.map((r) => (
                                  <button
                                    key={r.emoji}
                                    type="button"
                                    className={`react-pill ${r.mine ? 'mine' : ''}`}
                                    onClick={() => react(m, r.emoji)}
                                    title={r.mine ? 'সরান' : 'যোগ দিন'}
                                  >
                                    {r.emoji} {bnDigits(r.count)}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              {pendingPhoto && (
                <div className="photo-preview">
                  <img src={pendingPhoto} alt="ছবির প্রিভিউ" />
                  <span>ছবি প্রস্তুত — পাঠান চাপুন</span>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setPendingPhoto(null)}
                    aria-label="ছবি বাদ দিন"
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>
              )}
              <form className="chat-form" onSubmit={send}>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  onChange={pickPhoto}
                />
                <button
                  type="button"
                  className="icon-btn photo-btn"
                  onClick={() => fileRef.current?.click()}
                  disabled={photoBusy}
                  title="ফটো পাঠান"
                  aria-label="ফটো পাঠান"
                >
                  <Icon name="image" />
                </button>
                <div className="emoji-wrap" ref={emojiRef}>
                  {showEmoji && (
                    <div className="emoji-panel">
                      {EMOJIS.map((emoji) => (
                        <button key={emoji} type="button" onClick={() => addEmoji(emoji)}>
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    className={`icon-btn emoji-btn ${showEmoji ? 'on' : ''}`}
                    onClick={() => setShowEmoji((v) => !v)}
                    title="ইমোজি"
                    aria-label="ইমোজি"
                  >
                    <Icon name="emoji" />
                  </button>
                </div>
                <input
                  ref={inputRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="বার্তা লিখুন…"
                  maxLength={2000}
                  autoComplete="off"
                />
                <button className="btn primary" type="submit" disabled={sending || (!draft.trim() && !pendingPhoto)}>
                  <Icon name="send" size={17} />
                  পাঠান
                </button>
              </form>
            </>
          ) : (
            <div className="chat-empty">
              বাম তালিকা থেকে সবার গ্রুপ বা একজনকে বেছে নিয়ে কথা শুরু করুন
            </div>
          )}
        </section>
      </div>

      {photoView && (
        <div className="photo-lightbox" onClick={() => setPhotoView(null)}>
          <img src={photoView} alt="বড় করে দেখা ছবি" />
          <button type="button" className="icon-btn lightbox-close" aria-label="বন্ধ করুন">
            <Icon name="close" />
          </button>
        </div>
      )}
    </div>
  );
}