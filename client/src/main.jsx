import React, { useState, useEffect, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import axios from 'axios';
import { io } from 'socket.io-client';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Cloud,
  LayoutDashboard,
  Ticket,
  Users,
  LogOut,
  Plus,
  Search,
  Bell,
  UserCheck,
  User as UserIcon,
  Download,
  AlertTriangle,
  Paperclip,
  Sliders,
  Sun,
  Moon,
  ShieldCheck
} from 'lucide-react';
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  Legend,
  XAxis,
  YAxis,
  Tooltip
} from 'recharts';
import './style.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const SOCKET_URL = API_BASE.replace(/\/api\/?$/, '');

const api = axios.create({ baseURL: API_BASE });
api.interceptors.request.use((c) => {
  const t = sessionStorage.getItem('token');
  if (t) c.headers.Authorization = `Bearer ${t}`;
  return c;
});

const priorities = ['Low', 'Medium', 'High', 'Critical'];
const statuses = ['Open', 'In Progress', 'Resolved', 'Closed'];
const categories = ['Server', 'Network', 'Database', 'Security', 'Application', 'Other'];
const blank = {
  title: '',
  description: '',
  priority: 'Medium',
  category: 'Other',
  status: 'Open',
  assignee: '',
  resolutionNotes: ''
};
const templates = [
  {
    label: 'Server Outage',
    title: 'Production server unresponsive',
    category: 'Server',
    priority: 'Critical',
    description: 'Affected host(s):\nError symptoms:\nStart time:\nImpact:'
  },
  {
    label: 'Database Latency',
    title: 'High database query latency',
    category: 'Database',
    priority: 'High',
    description: 'Database instance:\nObserved latency:\nSlow queries / locks:'
  },
  {
    label: 'Security Alert',
    title: 'Suspicious access or security alert',
    category: 'Security',
    priority: 'Critical',
    description: 'Source IP / User:\nAlert details:\nContainment taken:'
  },
  {
    label: 'Access / Network',
    title: 'VPN or network connectivity issue',
    category: 'Network',
    priority: 'Medium',
    description: 'Affected service/subnet:\nError message:'
  }
];

const options = (a) => a.map((x) => <option key={x}>{x}</option>);

const isOverdue = (i) =>
  ['Open', 'In Progress'].includes(i.status) && i.dueAt && new Date(i.dueAt) < new Date();

const formatDue = (i) => {
  if (!i.dueAt) return '—';
  const d = new Date(i.dueAt);
  if (['Resolved', 'Closed'].includes(i.status)) return d.toLocaleDateString();
  const diffH = Math.round((d - Date.now()) / 3600000);
  if (diffH < 0) return `${Math.abs(diffH)}h overdue`;
  return `${diffH}h left`;
};

function AttachmentCard({ att }) {
  const [previewUrl, setPreviewUrl] = useState('');
  const isImg = att.mimetype?.startsWith('image/');

  useEffect(() => {
    if (!isImg) return;
    let active = true;
    let objUrl = '';
    api
      .get(`/uploads/${att.filename}`, { responseType: 'blob' })
      .then((res) => {
        objUrl = URL.createObjectURL(res.data);
        if (active) setPreviewUrl(objUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [att.filename, isImg]);

  async function downloadFile(e) {
    e.preventDefault();
    const res = await api.get(`/uploads/${att.filename}`, { responseType: 'blob' });
    const objUrl = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = att.originalName || att.filename;
    a.click();
    URL.revokeObjectURL(objUrl);
  }

  return (
    <div className="att-card">
      {isImg && previewUrl && <img src={previewUrl} alt={att.originalName} />}
      <a href="#download" onClick={downloadFile}>
        {att.originalName}
      </a>
      <small>{Math.round((att.size || 0) / 1024)} KB</small>
    </div>
  );
}

function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'light');
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);

  const [user, setUser] = useState(() => JSON.parse(sessionStorage.getItem('user') || 'null'));
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'register' | 'forgot'
  const [needs2FA, setNeeds2FA] = useState(false);
  const [loginCreds, setLoginCreds] = useState({ email: '', password: '', totpCode: '' });
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPw, setResetNewPw] = useState('');
  const [devResetHint, setDevResetHint] = useState('');

  const [page, setPage] = useState('Dashboard');
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [stats, setStats] = useState({
    total: 0,
    open: 0,
    inProgress: 0,
    resolved: 0,
    closed: 0,
    overdue: 0,
    mttrHours: 0,
    slaCompliancePct: 100,
    byPriority: { Low: 0, Medium: 0, High: 0, Critical: 0 },
    trend: []
  });
  const [users, setUsers] = useState([]);
  const [settings, setSettings] = useState({
    autoAssignMap: {},
    autoEscalate: false,
    webhookUrl: '',
    alertEmail: ''
  });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [priority, setPriority] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [sort, setSort] = useState('new');
  const [pageNum, setPageNum] = useState(1);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkAssignId, setBulkAssignId] = useState('');
  const [bulkStatus, setBulkStatus] = useState('');

  const [edit, setEdit] = useState(null);
  const [newFiles, setNewFiles] = useState([]);
  const [extraFiles, setExtraFiles] = useState([]);
  const [comment, setComment] = useState('');

  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifs, setShowNotifs] = useState(false);
  const [toast, setToast] = useState('');

  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [twoFaSetup, setTwoFaSetup] = useState(null);
  const [twoFaCode, setTwoFaCode] = useState('');

  const admin = user?.role === 'admin';
  const token = sessionStorage.getItem('token') || '';

  async function run(fn) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e.response?.data?.message || e.message);
    } finally {
      setBusy(false);
    }
  }

  const buildFilterParams = useCallback(
    (overrideLimit) => ({
      page: overrideLimit ? 1 : pageNum,
      limit: overrideLimit || 10,
      q: query.trim() || undefined,
      status: filter || undefined,
      priority: priority || undefined,
      overdue: overdueOnly ? 'true' : undefined,
      assignedToMe: page === 'My Assigned' ? 'true' : undefined,
      sort
    }),
    [pageNum, query, filter, priority, overdueOnly, page, sort]
  );

  const loadIncidents = useCallback(async () => {
    if (!user) return;
    const { data } = await api.get('/incidents', { params: buildFilterParams() });
    setItems(data.items);
    setTotal(data.total);
    setPages(data.pages);
    setStats(data.stats);
    setSelectedIds([]);
  }, [user, buildFilterParams]);

  const loadNotifications = useCallback(async () => {
    if (!user) return;
    const { data } = await api.get('/notifications');
    setNotifications(data.items);
    setUnreadCount(data.unreadCount);
  }, [user]);

  const loadAll = useCallback(async () => {
    if (!user) return;
    await loadIncidents();
    await loadNotifications();
    if (user.role === 'admin') {
      const [uRes, sRes] = await Promise.all([api.get('/users'), api.get('/settings')]);
      setUsers(uRes.data);
      setSettings(sRes.data);
    }
  }, [user, loadIncidents, loadNotifications]);

  useEffect(() => {
    if (user) run(loadAll);
  }, [user, loadAll]);

  useEffect(() => {
    setPageNum(1);
  }, [query, filter, priority, overdueOnly, sort, page]);

  useEffect(() => {
    if (!user || !token) return;
    const socket = io(SOCKET_URL, { auth: { token } });
    socket.on('notification', (n) => {
      setNotifications((prev) => [n, ...prev].slice(0, 30));
      setUnreadCount((c) => c + 1);
      setToast(n.message);
      setTimeout(() => setToast(''), 4500);
    });
    socket.on('incident:changed', () => {
      loadIncidents().catch(() => {});
    });
    return () => socket.disconnect();
  }, [user, token, loadIncidents]);

  function logout() {
    sessionStorage.clear();
    setUser(null);
    setNeeds2FA(false);
    setEdit(null);
    setItems([]);
    setUsers([]);
    setNotifications([]);
    setUnreadCount(0);
    setError('');
    setPage('Dashboard');
  }

  async function openIncidentById(id) {
    if (!id) return;
    await run(async () => {
      const { data } = await api.get(`/incidents/${id}`);
      setEdit({ ...data, assignee: data.assignee?._id || '' });
      setShowNotifs(false);
    });
  }

  async function exportData(type) {
    await run(async () => {
      const { data } = await api.get('/incidents', { params: buildFilterParams(100) });
      const rows = data.items;
      if (!rows.length) {
        setError('No incidents to export.');
        return;
      }
      if (type === 'csv') {
        const header = ['Title', 'Category', 'Priority', 'Status', 'Assignee', 'Due Date', 'Overdue', 'Created'];
        const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = [
          header.join(','),
          ...rows.map((i) =>
            [
              csvCell(i.title),
              csvCell(i.category),
              csvCell(i.priority),
              csvCell(i.status),
              csvCell(i.assignee?.name || 'Unassigned'),
              csvCell(i.dueAt ? new Date(i.dueAt).toLocaleString() : ''),
              csvCell(isOverdue(i) ? 'Yes' : 'No'),
              csvCell(new Date(i.createdAt).toLocaleString())
            ].join(',')
          )
        ];
        const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `cloudresolve-incidents-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      } else {
        const doc = new jsPDF({ orientation: 'landscape' });
        doc.setFontSize(16);
        doc.text('CloudResolve Incident Report', 14, 16);
        doc.setFontSize(10);
        doc.text(`Generated: ${new Date().toLocaleString()} | Total exported: ${rows.length}`, 14, 23);
        autoTable(doc, {
          startY: 28,
          head: [['Title', 'Category', 'Priority', 'Status', 'Assignee', 'SLA Due', 'Created']],
          body: rows.map((i) => [
            i.title,
            i.category,
            i.priority,
            isOverdue(i) ? `${i.status} (OVERDUE)` : i.status,
            i.assignee?.name || 'Unassigned',
            i.dueAt ? new Date(i.dueAt).toLocaleDateString() : '—',
            new Date(i.createdAt).toLocaleDateString()
          ])
        });
        doc.save(`cloudresolve-incidents-${new Date().toISOString().slice(0, 10)}.pdf`);
      }
    });
  }

  if (!user) {
    return (
      <main className="login">
        <div className="panel auth">
          <Cloud size={42} />
          <h1>CloudResolve</h1>
          <p>Cloud incident management workspace</p>

          {authMode === 'forgot' ? (
            <>
              <h2>Reset password</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    const { data } = await api.post('/auth/forgot-password', { email: resetEmail });
                    setNotice(data.message);
                    if (data.devResetToken) setDevResetHint(data.devResetToken);
                  });
                }}
              >
                <input
                  type="email"
                  placeholder="Your account email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                />
                <button disabled={busy}>Request reset code</button>
              </form>
              {devResetHint && (
                <p className="success">
                  Local dev reset code: <strong>{devResetHint}</strong>
                </p>
              )}
              <form
                style={{ marginTop: 12 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    const { data } = await api.post('/auth/reset-password', {
                      email: resetEmail,
                      token: resetCode,
                      newPassword: resetNewPw
                    });
                    setNotice(data.message);
                    setAuthMode('login');
                    setDevResetHint('');
                  });
                }}
              >
                <input
                  placeholder="Reset code"
                  required
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                />
                <input
                  type="password"
                  placeholder="New password (min 8 chars)"
                  minLength={8}
                  required
                  value={resetNewPw}
                  onChange={(e) => setResetNewPw(e.target.value)}
                />
                <button disabled={busy}>Reset password</button>
              </form>
              {error && <p className="error">{error}</p>}
              {notice && <p className="success">{notice}</p>}
              <button
                type="button"
                className="secondary"
                style={{ width: '100%', marginTop: 10 }}
                onClick={() => {
                  setAuthMode('login');
                  setError('');
                  setNotice('');
                }}
              >
                Back to sign in
              </button>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (authMode === 'register') {
                  const data = Object.fromEntries(new FormData(e.target));
                  run(async () => {
                    const { data: d } = await api.post('/register', data);
                    sessionStorage.setItem('token', d.token);
                    sessionStorage.setItem('user', JSON.stringify(d.user));
                    setUser(d.user);
                  });
                } else {
                  run(async () => {
                    const { data: d } = await api.post('/login', loginCreds);
                    if (d.requires2FA) {
                      setNeeds2FA(true);
                      return;
                    }
                    sessionStorage.setItem('token', d.token);
                    sessionStorage.setItem('user', JSON.stringify(d.user));
                    setUser(d.user);
                    setNeeds2FA(false);
                  });
                }
              }}
            >
              <h2>{authMode === 'register' ? 'Create account' : 'Welcome back'}</h2>
              {authMode === 'register' ? (
                <>
                  <input name="name" placeholder="Full name" required />
                  <input name="email" type="email" placeholder="Email address" required />
                  <input name="password" type="password" placeholder="Password" minLength={8} required />
                </>
              ) : (
                <>
                  <input
                    type="email"
                    placeholder="Email address"
                    required
                    value={loginCreds.email}
                    onChange={(e) => setLoginCreds({ ...loginCreds, email: e.target.value })}
                  />
                  <input
                    type="password"
                    placeholder="Password"
                    minLength={8}
                    required
                    value={loginCreds.password}
                    onChange={(e) => setLoginCreds({ ...loginCreds, password: e.target.value })}
                  />
                  {needs2FA && (
                    <input
                      placeholder="6-digit 2FA code"
                      required
                      value={loginCreds.totpCode}
                      onChange={(e) => setLoginCreds({ ...loginCreds, totpCode: e.target.value })}
                    />
                  )}
                </>
              )}
              {error && <p className="error">{error}</p>}
              {notice && <p className="success">{notice}</p>}
              <button disabled={busy}>
                {busy ? 'Please wait…' : authMode === 'register' ? 'Register' : needs2FA ? 'Verify & Sign in' : 'Sign in'}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setAuthMode(authMode === 'register' ? 'login' : 'register');
                  setNeeds2FA(false);
                  setError('');
                }}
              >
                {authMode === 'register' ? 'Already registered? Sign in' : 'Create an employee account'}
              </button>
              {authMode === 'login' && (
                <button
                  type="button"
                  className="link"
                  style={{ textAlign: 'center' }}
                  onClick={() => {
                    setAuthMode('forgot');
                    setError('');
                  }}
                >
                  Forgot password?
                </button>
              )}
            </form>
          )}
        </div>
      </main>
    );
  }

  const statusChartData = [
    { name: 'Open', value: stats.open },
    { name: 'In Progress', value: stats.inProgress },
    { name: 'Resolved', value: stats.resolved },
    { name: 'Closed', value: stats.closed }
  ];
  const colors = ['#2563eb', '#f59e0b', '#16a34a', '#64748b'];
  const priorityChartData = priorities.map((name) => ({
    name,
    count: stats.byPriority?.[name] || 0
  }));

  const engineers = users.filter((u) => u.role === 'engineer');
  const navItems = [
    ['Dashboard', LayoutDashboard],
    ['Incidents', Ticket],
    ['My Assigned', UserCheck],
    ...(admin ? [['Team', Users], ['Automation', Sliders]] : []),
    ['Profile', UserIcon]
  ];

  const showTable = ['Dashboard', 'Incidents', 'My Assigned'].includes(page);

  return (
    <div className="shell">
      <aside>
        <h2>
          <Cloud /> CloudResolve
        </h2>
        <small>OPERATIONS WORKSPACE</small>
        {navItems.map(([name, Icon]) => (
          <button
            key={name}
            className={page === name ? 'active' : 'nav'}
            onClick={() => {
              setPage(name);
              setEdit(null);
            }}
          >
            <Icon size={18} />
            {name}
          </button>
        ))}
        <div className="bottom">
          <p style={{ margin: 0 }}>
            {user.name}
            <small>{user.role}</small>
          </p>
          <button
            className="nav"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
          <button className="nav" onClick={logout}>
            <LogOut size={18} /> Sign out
          </button>
        </div>
      </aside>

      <main>
        <header>
          <div>
            <small>WORKSPACE / {page.toUpperCase()}</small>
            <h1>{page}</h1>
          </div>
          <div className="header-actions">
            <button
              type="button"
              className="bell-btn"
              title="Notifications"
              onClick={() => setShowNotifs((v) => !v)}
            >
              <Bell size={18} />
              {unreadCount > 0 && <span className="badge">{unreadCount}</span>}
            </button>
            <button
              onClick={() => {
                setPage('Incidents');
                setEdit({ ...blank });
                setNewFiles([]);
              }}
            >
              <Plus size={18} /> New incident
            </button>

            {showNotifs && (
              <div className="notif-pop">
                <div className="filters" style={{ justifyContent: 'space-between', marginTop: 0 }}>
                  <strong>Notifications</strong>
                  <button
                    type="button"
                    className="link"
                    onClick={() =>
                      run(async () => {
                        await api.patch('/notifications/read', {});
                        await loadNotifications();
                      })
                    }
                  >
                    Mark all read
                  </button>
                </div>
                {notifications.length === 0 ? (
                  <p>
                    <small>No notifications yet.</small>
                  </p>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n._id}
                      className={`notif-item ${!n.read ? 'notif-unread' : ''}`}
                      onClick={async () => {
                        if (!n.read) {
                          await api.patch('/notifications/read', { id: n._id });
                          await loadNotifications();
                        }
                        if (n.incidentId) await openIncidentById(n.incidentId);
                      }}
                    >
                      <div>{n.message}</div>
                      <small>{new Date(n.createdAt).toLocaleString()}</small>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </header>

        {error && <p className="error">{error}</p>}
        {notice && <p className="success">{notice}</p>}

        {stats.overdue > 0 && page === 'Dashboard' && (
          <div className="alert-banner">
            <span>
              <AlertTriangle size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              <strong>{stats.overdue} overdue incident(s)</strong> have exceeded their SLA target!
            </span>
            <button
              className="danger"
              onClick={() => {
                setPage('Incidents');
                setOverdueOnly(true);
              }}
            >
              View overdue
            </button>
          </div>
        )}

        {page === 'Dashboard' && (
          <>
            <div className="cards">
              {[
                { name: 'Total', value: stats.total },
                { name: 'Open', value: stats.open },
                { name: 'In Progress', value: stats.inProgress },
                { name: 'Overdue SLA', value: stats.overdue },
                { name: 'MTTR (hrs)', value: stats.mttrHours ?? 0 },
                { name: 'SLA Compliance', value: `${stats.slaCompliancePct ?? 100}%` }
              ].map((s) => (
                <div className="panel" key={s.name}>
                  <small>{s.name}</small>
                  <h1 style={s.name === 'Overdue SLA' && s.value > 0 ? { color: '#b91c1c' } : undefined}>
                    {s.value}
                  </h1>
                </div>
              ))}
            </div>

            <div className="charts">
              <div className="panel">
                <h3>Incident status</h3>
                {stats.total ? (
                  <ResponsiveContainer width="100%" height={230}>
                    <PieChart>
                      <Pie data={statusChartData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} label>
                        {statusChartData.map((s, i) => (
                          <Cell key={s.name} fill={colors[i]} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <p>No incidents yet.</p>
                )}
              </div>
              <div className="panel">
                <h3>Priority distribution</h3>
                <ResponsiveContainer width="100%" height={230}>
                  <BarChart data={priorityChartData}>
                    <XAxis dataKey="name" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#2563eb" radius={[5, 5, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="panel">
              <h3>7-Day Incident Trend (Created vs Resolved)</h3>
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={stats.trend || []}>
                  <XAxis dataKey="date" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="created" stroke="#2563eb" strokeWidth={2} />
                  <Line type="monotone" dataKey="resolved" stroke="#16a34a" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </>
        )}

        {page === 'Team' && (
          <div className="panel">
            <h3>Team members</h3>
            {users.map((u) => (
              <div className="team" key={u._id}>
                <span>
                  {u.name} · {u.email}
                </span>
                {u.role === 'admin' ? (
                  <b>Admin</b>
                ) : (
                  <select
                    value={u.role}
                    onChange={(e) =>
                      run(async () => {
                        await api.patch('/users/' + u._id, { role: e.target.value });
                        await loadAll();
                      })
                    }
                  >
                    {options(['employee', 'engineer'])}
                  </select>
                )}
              </div>
            ))}
          </div>
        )}

        {page === 'Automation' && admin && (
          <div className="profile-grid">
            <div className="panel">
              <h3>Auto-Assignment Rules (by Category)</h3>
              <p>
                <small>Automatically assign new incidents in a category to a designated support engineer.</small>
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    const { data } = await api.put('/settings', settings);
                    setSettings(data);
                    setNotice('Automation settings saved');
                  });
                }}
              >
                {categories.map((cat) => (
                  <label key={cat}>
                    {cat}
                    <select
                      value={settings.autoAssignMap?.[cat] || ''}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          autoAssignMap: { ...settings.autoAssignMap, [cat]: e.target.value }
                        })
                      }
                    >
                      <option value="">Manual assignment</option>
                      {engineers.map((eng) => (
                        <option key={eng._id} value={eng._id}>
                          {eng.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <button disabled={busy}>Save Rules</button>
              </form>
            </div>

            <div className="panel">
              <h3>SLA Escalation & External Alerts</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    const { data } = await api.put('/settings', settings);
                    setSettings(data);
                    setNotice('Alert settings saved');
                  });
                }}
              >
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.autoEscalate)}
                    onChange={(e) => setSettings({ ...settings, autoEscalate: e.target.checked })}
                  />
                  Auto-escalate priority when SLA deadline is breached
                </label>
                <label>
                  Slack / Discord / Teams Webhook URL
                  <input
                    type="url"
                    placeholder="https://hooks.slack.com/services/..."
                    value={settings.webhookUrl || ''}
                    onChange={(e) => setSettings({ ...settings, webhookUrl: e.target.value })}
                  />
                </label>
                <label>
                  Alert Notification Email (requires SMTP_* in server .env)
                  <input
                    type="email"
                    placeholder="oncall@example.com"
                    value={settings.alertEmail || ''}
                    onChange={(e) => setSettings({ ...settings, alertEmail: e.target.value })}
                  />
                </label>
                <div className="filters" style={{ margin: 0 }}>
                  <button disabled={busy}>Save Alerts</button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const { data } = await api.post('/settings/test-webhook');
                        setNotice(data.message);
                      })
                    }
                  >
                    Test Alert
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {page === 'Profile' && (
          <div className="profile-grid">
            <div className="panel">
              <h3>Account Details</h3>
              <p>
                <strong>Name:</strong> {user.name}
              </p>
              <p>
                <strong>Email:</strong> {user.email}
              </p>
              <p>
                <strong>Role:</strong> <span className="tag">{user.role}</span>
              </p>

              <h3 style={{ marginTop: 22 }}>
                <ShieldCheck size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                Two-Factor Authentication (2FA)
              </h3>
              {user.twoFactorEnabled ? (
                <div>
                  <p className="success">2FA is currently enabled on your account.</p>
                  <button
                    className="danger"
                    disabled={busy}
                    onClick={() => {
                      const password = prompt('Enter your current password to disable 2FA:');
                      if (!password) return;
                      run(async () => {
                        await api.post('/auth/2fa/disable', { password });
                        const updated = { ...user, twoFactorEnabled: false };
                        sessionStorage.setItem('user', JSON.stringify(updated));
                        setUser(updated);
                        setNotice('2FA disabled');
                      });
                    }}
                  >
                    Disable 2FA
                  </button>
                </div>
              ) : twoFaSetup ? (
                <div>
                  <p>Scan this QR code with Google Authenticator / Authy, then enter the 6-digit code:</p>
                  <img src={twoFaSetup.qrDataUrl} alt="2FA QR Code" style={{ width: 160, borderRadius: 8 }} />
                  <p>
                    <small>Manual key: {twoFaSetup.secret}</small>
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(async () => {
                        await api.post('/auth/2fa/verify', { code: twoFaCode });
                        const updated = { ...user, twoFactorEnabled: true };
                        sessionStorage.setItem('user', JSON.stringify(updated));
                        setUser(updated);
                        setTwoFaSetup(null);
                        setTwoFaCode('');
                        setNotice('2FA enabled successfully');
                      });
                    }}
                  >
                    <input
                      placeholder="Enter 6-digit code"
                      required
                      value={twoFaCode}
                      onChange={(e) => setTwoFaCode(e.target.value)}
                    />
                    <button disabled={busy}>Verify & Enable 2FA</button>
                  </form>
                </div>
              ) : (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const { data } = await api.post('/auth/2fa/setup');
                      setTwoFaSetup(data);
                    })
                  }
                >
                  Enable 2FA
                </button>
              )}
            </div>

            <div className="panel">
              <h3>Change Password</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (pwForm.newPassword !== pwForm.confirmPassword) {
                    setError('New passwords do not match');
                    return;
                  }
                  run(async () => {
                    const { data } = await api.post('/auth/change-password', {
                      currentPassword: pwForm.currentPassword,
                      newPassword: pwForm.newPassword
                    });
                    setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
                    setNotice(data.message || 'Password updated');
                  });
                }}
              >
                <label>
                  Current password
                  <input
                    type="password"
                    required
                    value={pwForm.currentPassword}
                    onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                  />
                </label>
                <label>
                  New password (min 8 chars)
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={pwForm.newPassword}
                    onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                  />
                </label>
                <label>
                  Confirm new password
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={pwForm.confirmPassword}
                    onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
                  />
                </label>
                <button disabled={busy}>Update Password</button>
              </form>
            </div>
          </div>
        )}

        {showTable && (
          <div className="panel">
            <div className="filters" style={{ justifyContent: 'space-between', marginTop: 0 }}>
              <h3 style={{ margin: 0 }}>
                {page === 'Dashboard'
                  ? 'Recent incidents'
                  : page === 'My Assigned'
                    ? 'Assigned to me'
                    : 'All incidents'}{' '}
                <small>({total})</small>
              </h3>
              <div className="filters" style={{ margin: 0 }}>
                <button type="button" className="secondary" onClick={() => exportData('csv')}>
                  <Download size={16} /> Export CSV
                </button>
                <button type="button" className="secondary" onClick={() => exportData('pdf')}>
                  <Download size={16} /> Export PDF
                </button>
              </div>
            </div>

            <div className="filters">
              <Search size={18} />
              <input
                placeholder="Search incidents"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="">All statuses</option>
                {options(statuses)}
              </select>
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="">All priorities</option>
                {options(priorities)}
              </select>
              <select value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="new">Newest</option>
                <option value="old">Oldest</option>
                <option value="priority">Priority</option>
                <option value="due">Due Soon</option>
              </select>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={overdueOnly}
                  onChange={(e) => setOverdueOnly(e.target.checked)}
                />
                Overdue only
              </label>
            </div>

            {admin && selectedIds.length > 0 && (
              <div className="bulk-bar">
                <strong>{selectedIds.length} selected</strong>
                <select value={bulkAssignId} onChange={(e) => setBulkAssignId(e.target.value)}>
                  <option value="">Assign engineer...</option>
                  {engineers.map((eng) => (
                    <option key={eng._id} value={eng._id}>
                      {eng.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="secondary"
                  disabled={!bulkAssignId || busy}
                  onClick={() =>
                    run(async () => {
                      await api.post('/incidents/bulk', {
                        ids: selectedIds,
                        action: 'assign',
                        value: bulkAssignId
                      });
                      setBulkAssignId('');
                      await loadIncidents();
                    })
                  }
                >
                  Apply Assign
                </button>
                <select value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)}>
                  <option value="">Change status...</option>
                  {options(statuses)}
                </select>
                <button
                  type="button"
                  className="secondary"
                  disabled={!bulkStatus || busy}
                  onClick={() => {
                    let resolutionNotes = '';
                    if (['Resolved', 'Closed'].includes(bulkStatus)) {
                      resolutionNotes = prompt('Enter resolution notes / post-mortem summary:') || '';
                      if (!resolutionNotes.trim()) return;
                    }
                    run(async () => {
                      await api.post('/incidents/bulk', {
                        ids: selectedIds,
                        action: 'status',
                        value: bulkStatus,
                        resolutionNotes
                      });
                      setBulkStatus('');
                      await loadIncidents();
                    });
                  }}
                >
                  Apply Status
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    if (confirm(`Delete ${selectedIds.length} incident(s)?`)) {
                      run(async () => {
                        await api.post('/incidents/bulk', { ids: selectedIds, action: 'delete' });
                        await loadIncidents();
                      });
                    }
                  }}
                >
                  Delete Selected
                </button>
              </div>
            )}

            <div className="table">
              <table>
                <thead>
                  <tr>
                    {admin && (
                      <th>
                        <input
                          type="checkbox"
                          checked={items.length > 0 && selectedIds.length === items.length}
                          onChange={(e) =>
                            setSelectedIds(e.target.checked ? items.map((x) => x._id) : [])
                          }
                        />
                      </th>
                    )}
                    {['Incident', 'Category', 'Priority', 'Status', 'Assignee', 'SLA Due', 'Created'].map(
                      (x) => (
                        <th key={x}>{x}</th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => {
                    const over = isOverdue(i);
                    const checked = selectedIds.includes(i._id);
                    return (
                      <tr
                        key={i._id}
                        className={over ? 'row-overdue' : ''}
                        onClick={() => {
                          setEdit({ ...i, assignee: i.assignee?._id || '' });
                          setExtraFiles([]);
                        }}
                      >
                        {admin && (
                          <td onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedIds((prev) =>
                                  e.target.checked ? [...prev, i._id] : prev.filter((id) => id !== i._id)
                                )
                              }
                            />
                          </td>
                        )}
                        <td>
                          <button
                            className="link"
                            onClick={() => {
                              setEdit({ ...i, assignee: i.assignee?._id || '' });
                              setExtraFiles([]);
                            }}
                          >
                            {i.title}
                          </button>
                          {i.attachments?.length > 0 && (
                            <Paperclip size={13} style={{ marginLeft: 6, color: '#64748b' }} />
                          )}
                        </td>
                        <td>{i.category}</td>
                        <td>
                          <span className={'tag ' + i.priority}>{i.priority}</span>
                        </td>
                        <td>{i.status}</td>
                        <td>{i.assignee?.name || 'Unassigned'}</td>
                        <td>
                          {over ? (
                            <span className="tag overdue-tag">{formatDue(i)}</span>
                          ) : (
                            <small>{formatDue(i)}</small>
                          )}
                        </td>
                        <td>{new Date(i.createdAt).toLocaleDateString()}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!items.length && <p>No matching incidents.</p>}
            </div>

            <div className="filters">
              <button disabled={pageNum <= 1} onClick={() => setPageNum((p) => p - 1)}>
                Previous
              </button>
              <span>
                Page {pageNum} of {pages}
              </span>
              <button disabled={pageNum >= pages} onClick={() => setPageNum((p) => p + 1)}>
                Next
              </button>
            </div>
          </div>
        )}

        {edit && (
          <div className="overlay">
            <section className="panel modal">
              <header>
                <h2>{edit._id ? 'Incident details' : 'Report incident'}</h2>
                <button className="secondary" onClick={() => setEdit(null)}>
                  Close
                </button>
              </header>

              {!edit._id && (
                <div className="templates">
                  <small style={{ alignSelf: 'center' }}>Templates:</small>
                  {templates.map((t) => (
                    <button
                      key={t.label}
                      type="button"
                      className="tpl-btn"
                      onClick={() =>
                        setEdit({
                          ...edit,
                          title: t.title,
                          category: t.category,
                          priority: t.priority,
                          description: t.description
                        })
                      }
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    if (edit._id) {
                      await api.patch('/incidents/' + edit._id, edit);
                    } else {
                      const fd = new FormData();
                      fd.append('title', edit.title);
                      fd.append('description', edit.description);
                      fd.append('priority', edit.priority);
                      fd.append('category', edit.category);
                      for (const f of newFiles) fd.append('attachments', f);
                      await api.post('/incidents', fd);
                    }
                    setEdit(null);
                    setNewFiles([]);
                    await loadIncidents();
                  });
                }}
              >
                {[
                  'title',
                  'description',
                  'category',
                  'priority',
                  ...(edit._id && (admin || user.role === 'engineer') ? ['status', 'resolutionNotes'] : []),
                  ...(edit._id && admin ? ['assignee'] : [])
                ].map((k) => {
                  const needsNotes = ['Resolved', 'Closed'].includes(edit.status);
                  return (
                    <label key={k}>
                      {k === 'resolutionNotes'
                        ? `Resolution Notes / Post-Mortem ${needsNotes ? '(Required)' : ''}`
                        : k}
                      {k === 'description' || k === 'resolutionNotes' ? (
                        <textarea
                          required={k === 'description' || (k === 'resolutionNotes' && needsNotes)}
                          placeholder={
                            k === 'resolutionNotes'
                              ? 'Describe root cause and resolution steps...'
                              : ''
                          }
                          value={edit[k] || ''}
                          onChange={(e) => setEdit({ ...edit, [k]: e.target.value })}
                        />
                      ) : k === 'title' ? (
                        <input
                          required
                          maxLength={150}
                          value={edit[k]}
                          onChange={(e) => setEdit({ ...edit, [k]: e.target.value })}
                        />
                      ) : (
                        <select
                          value={edit[k]}
                          onChange={(e) => setEdit({ ...edit, [k]: e.target.value })}
                        >
                          {k === 'assignee' ? (
                            <>
                              <option value="">Unassigned</option>
                              {engineers.map((u) => (
                                <option key={u._id} value={u._id}>
                                  {u.name}
                                </option>
                              ))}
                            </>
                          ) : (
                            options({ category: categories, priority: priorities, status: statuses }[k])
                          )}
                        </select>
                      )}
                    </label>
                  );
                })}

                {!edit._id && (
                  <label>
                    Attachments (Screenshots / Logs, max 5 files, 5MB each)
                    <input
                      type="file"
                      multiple
                      accept=".png,.jpg,.jpeg,.gif,.webp,.txt,.log,.json,.csv,.pdf"
                      onChange={(e) => setNewFiles(Array.from(e.target.files || []))}
                    />
                  </label>
                )}

                <button disabled={busy}>Save incident</button>
                {admin && edit._id && (
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      if (confirm('Delete this incident?')) {
                        run(async () => {
                          await api.delete('/incidents/' + edit._id);
                          setEdit(null);
                          await loadIncidents();
                        });
                      }
                    }}
                  >
                    Delete
                  </button>
                )}
              </form>

              {edit._id && (
                <>
                  <h3>Attachments ({edit.attachments?.length || 0})</h3>
                  {edit.attachments?.length > 0 && (
                    <div className="attachments">
                      {edit.attachments.map((att) => (
                        <AttachmentCard key={att._id || att.filename} att={att} />
                      ))}
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!extraFiles.length) return;
                      run(async () => {
                        const fd = new FormData();
                        for (const f of extraFiles) fd.append('attachments', f);
                        const { data } = await api.post(`/incidents/${edit._id}/attachments`, fd);
                        setEdit({ ...data, assignee: data.assignee?._id || '' });
                        setExtraFiles([]);
                        await loadIncidents();
                      });
                    }}
                  >
                    <div className="filters" style={{ margin: 0 }}>
                      <input
                        type="file"
                        multiple
                        accept=".png,.jpg,.jpeg,.gif,.webp,.txt,.log,.json,.csv,.pdf"
                        onChange={(e) => setExtraFiles(Array.from(e.target.files || []))}
                      />
                      <button type="submit" className="secondary" disabled={busy || !extraFiles.length}>
                        Upload files
                      </button>
                    </div>
                  </form>

                  <h3>Comments</h3>
                  {edit.comments?.map((c) => (
                    <p key={c._id}>
                      <b>{c.author}</b> — {c.text}{' '}
                      <small>({new Date(c.at).toLocaleString()})</small>
                    </p>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(async () => {
                        const { data } = await api.post('/incidents/' + edit._id + '/comments', {
                          text: comment
                        });
                        setEdit({ ...data, assignee: data.assignee?._id || '' });
                        setComment('');
                        await loadIncidents();
                      });
                    }}
                  >
                    <input
                      required
                      placeholder="Write a comment"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />
                    <button disabled={busy}>Add comment</button>
                  </form>

                  <h3>Activity history</h3>
                  {edit.history?.map((h) => (
                    <p key={h._id}>
                      {h.action} · <strong>{h.author}</strong> ·{' '}
                      <small>{new Date(h.at).toLocaleString()}</small>
                    </p>
                  ))}
                </>
              )}
              {error && <p className="error">{error}</p>}
            </section>
          </div>
        )}

        {toast && <div className="toast">{toast}</div>}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
