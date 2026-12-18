import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import cors from 'cors';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { Server } from 'socket.io';
import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import { generateSecret, generateURI, verifySync } from 'otplib';
import 'dotenv/config';

if (!process.env.JWT_SECRET || !process.env.MONGO_URI) {
  throw Error('Configure .env with JWT_SECRET and MONGO_URI');
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.join(__dirname, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

const app = express();
const server = http.createServer(app);
const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
const io = new Server(server, { cors: { origin: clientOrigin } });

app.use(cors({ origin: clientOrigin }));
app.use(express.json({ limit: '100kb' }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many authentication attempts, please try again later.' }
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many requests, please slow down.' }
});

const priorities = ['Low', 'Medium', 'High', 'Critical'];
const statuses = ['Open', 'In Progress', 'Resolved', 'Closed'];
const categories = ['Server', 'Network', 'Database', 'Security', 'Application', 'Other'];
const SLA_HOURS = { Critical: 4, High: 12, Medium: 24, Low: 72 };
const PRIORITY_RANK = { Low: 1, Medium: 2, High: 3, Critical: 4 };

const computeDue = (priority, base = Date.now()) =>
  new Date(new Date(base).getTime() + (SLA_HOURS[priority] || 24) * 3600000);

const User = mongoose.model(
  'User',
  new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true, select: false },
    role: { type: String, enum: ['employee', 'admin', 'engineer'], default: 'employee' },
    resetToken: { type: String, select: false, default: null },
    resetExpires: { type: Date, select: false, default: null },
    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, select: false, default: null }
  })
);

const Incident = mongoose.model(
  'Incident',
  new mongoose.Schema(
    {
      title: { type: String, required: true, trim: true, maxlength: 150 },
      description: { type: String, required: true, trim: true, maxlength: 5000 },
      priority: { type: String, enum: priorities, default: 'Medium' },
      priorityRank: { type: Number, default: 2 },
      status: { type: String, enum: statuses, default: 'Open' },
      category: { type: String, enum: categories, default: 'Other' },
      dueAt: { type: Date },
      resolutionNotes: { type: String, trim: true, maxlength: 5000, default: '' },
      resolvedAt: { type: Date, default: null },
      owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      assignee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      attachments: [
        {
          filename: String,
          originalName: String,
          mimetype: String,
          size: Number,
          uploadedBy: String,
          at: { type: Date, default: Date.now }
        }
      ],
      comments: [
        {
          author: String,
          text: { type: String, required: true, maxlength: 2000 },
          at: { type: Date, default: Date.now }
        }
      ],
      history: [
        {
          action: String,
          author: String,
          at: { type: Date, default: Date.now }
        }
      ]
    },
    { timestamps: true }
  )
);

const Notification = mongoose.model(
  'Notification',
  new mongoose.Schema(
    {
      user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
      message: { type: String, required: true, maxlength: 300 },
      incidentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Incident', default: null },
      read: { type: Boolean, default: false }
    },
    { timestamps: true }
  )
);

const Setting = mongoose.model(
  'Setting',
  new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    value: { type: mongoose.Schema.Types.Mixed, default: {} }
  })
);

const DEFAULT_AUTOMATION = {
  autoAssignMap: {},
  autoEscalate: false,
  webhookUrl: '',
  alertEmail: ''
};

const getAutomationSettings = async () => {
  const doc = await Setting.findOne({ key: 'automation' });
  return { ...DEFAULT_AUTOMATION, ...(doc?.value || {}) };
};

const sendMail = async (to, subject, text) => {
  if (!to || !process.env.SMTP_HOST) return false;
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined
    });
    await transporter.sendMail({
      from: process.env.SMTP_FROM || 'noreply@cloudresolve.local',
      to,
      subject,
      text
    });
    return true;
  } catch (err) {
    console.error('Email send failed:', err.message);
    return false;
  }
};

const sendExternalAlert = async (title, message) => {
  const cfg = await getAutomationSettings();
  if (cfg.webhookUrl) {
    try {
      await fetch(cfg.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: `*${title}*\n${message}`, content: `**${title}**\n${message}` })
      });
    } catch (err) {
      console.error('Webhook failed:', err.message);
    }
  }
  if (cfg.alertEmail) {
    await sendMail(cfg.alertEmail, `[CloudResolve] ${title}`, message);
  }
};

const allowedExts = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.txt', '.log', '.json', '.csv', '.pdf']);
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowedExts.has(ext)) {
      return cb(new Error('Unsupported file type. Allowed: images, .txt, .log, .json, .csv, .pdf'));
    }
    cb(null, true);
  }
});

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const fail = (res, status, message) => res.status(status).json({ message });

const verifyToken = async (token) => {
  if (!token) return null;
  const payload = jwt.verify(token, process.env.JWT_SECRET);
  return User.findById(payload.sub);
};

const auth = wrap(async (req, res, next) => {
  try {
    const headerToken = req.headers.authorization?.split(' ')[1];
    const user = await verifyToken(headerToken);
    if (!user) return fail(res, 401, 'Unauthorized');
    req.user = user;
    next();
  } catch {
    return fail(res, 401, 'Please sign in');
  }
});

const scope = (u) =>
  u.role === 'admin'
    ? {}
    : u.role === 'engineer'
      ? { $or: [{ owner: u.id }, { assignee: u.id }] }
      : { owner: u.id };

const session = (u, res) =>
  res.json({
    token: jwt.sign({ sub: u.id }, process.env.JWT_SECRET, { expiresIn: '8h' }),
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      twoFactorEnabled: Boolean(u.twoFactorEnabled)
    }
  });

const notifyUser = async (userId, message, incidentId = null) => {
  if (!userId) return;
  const doc = await Notification.create({ user: userId, message, incidentId });
  io.to(`user:${userId}`).emit('notification', doc);
};

const emitIncidentUpdate = (incidentId) => {
  io.emit('incident:changed', { incidentId });
};

const runAutoEscalation = async () => {
  const cfg = await getAutomationSettings();
  if (!cfg.autoEscalate) return;
  const now = new Date();
  const breached = await Incident.find({
    status: { $in: ['Open', 'In Progress'] },
    dueAt: { $lt: now },
    priority: { $ne: 'Critical' }
  });
  for (const inc of breached) {
    const idx = priorities.indexOf(inc.priority);
    const nextPriority = priorities[Math.min(priorities.length - 1, idx + 1)];
    if (nextPriority !== inc.priority) {
      const old = inc.priority;
      inc.priority = nextPriority;
      inc.priorityRank = PRIORITY_RANK[nextPriority];
      inc.history.push({
        action: `Auto-escalated from ${old} to ${nextPriority} (SLA breach)`,
        author: 'System'
      });
      await inc.save();
      await notifyUser(inc.owner, `Incident "${inc.title}" auto-escalated to ${nextPriority}`, inc.id);
      if (inc.assignee) {
        await notifyUser(inc.assignee, `Incident "${inc.title}" auto-escalated to ${nextPriority}`, inc.id);
      }
      await sendExternalAlert('SLA Breach Auto-Escalation', `"${inc.title}" escalated from ${old} to ${nextPriority}.`);
      emitIncidentUpdate(inc.id);
    }
  }
};

io.use(async (socket, next) => {
  try {
    const user = await verifyToken(socket.handshake.auth?.token);
    if (!user) return next(new Error('Unauthorized'));
    socket.user = user;
    next();
  } catch {
    next(new Error('Unauthorized'));
  }
});

io.on('connection', (socket) => {
  socket.join(`user:${socket.user.id}`);
});

app.get('/api/health', (_req, res) =>
  res.json({
    ok: true,
    storage: {
      database: 'MongoDB',
      uploads: 'local-disk (server/uploads)'
    }
  })
);

app.post(
  '/api/register',
  authLimiter,
  wrap(async (req, res) => {
    const { name, email, password } = req.body;
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof email !== 'string' ||
      !/^\S+@\S+\.\S+$/.test(email) ||
      typeof password !== 'string' ||
      password.length < 8 ||
      Buffer.byteLength(password) > 72
    ) {
      return fail(res, 400, 'Valid name, email and password (8-72 bytes) required');
    }
    const u = await User.create({
      name: name.trim(),
      email,
      password: await bcrypt.hash(password, 12)
    });
    session(u, res);
  })
);

app.post(
  '/api/login',
  authLimiter,
  wrap(async (req, res) => {
    if (typeof req.body.email !== 'string' || typeof req.body.password !== 'string') {
      return fail(res, 400, 'Invalid credentials');
    }
    const u = await User.findOne({ email: req.body.email.trim().toLowerCase() }).select('+password +twoFactorSecret');
    if (!u || !(await bcrypt.compare(req.body.password, u.password))) {
      return fail(res, 401, 'Invalid credentials');
    }
    if (u.twoFactorEnabled) {
      const code = String(req.body.totpCode || '').trim();
      if (!code) {
        return res.json({ requires2FA: true });
      }
      if (!u.twoFactorSecret || !verifySync({ token: code, secret: u.twoFactorSecret }).valid) {
        return fail(res, 401, 'Invalid 2FA verification code');
      }
    }
    session(u, res);
  })
);

app.post(
  '/api/auth/forgot-password',
  authLimiter,
  wrap(async (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email) return fail(res, 400, 'Email is required');
    const u = await User.findOne({ email }).select('+resetToken +resetExpires');
    if (!u) {
      return res.json({ message: 'If that email exists, a reset code has been generated.' });
    }
    const token = crypto.randomBytes(4).toString('hex').toUpperCase();
    u.resetToken = token;
    u.resetExpires = new Date(Date.now() + 15 * 60 * 1000);
    await u.save();

    const sent = await sendMail(u.email, 'CloudResolve Password Reset', `Your password reset code is: ${token} (valid for 15 minutes).`);
    const isDev = process.env.NODE_ENV !== 'production';
    res.json({
      message: sent
        ? 'Reset code sent to your email.'
        : isDev
          ? 'Reset code generated (local dev mode; use devResetToken).'
          : 'If that email exists, a reset code has been sent.',
      ...(!sent && isDev ? { devResetToken: token } : {})
    });
  })
);

app.post(
  '/api/auth/reset-password',
  authLimiter,
  wrap(async (req, res) => {
    const { email, token, newPassword } = req.body;
    if (
      typeof email !== 'string' ||
      typeof token !== 'string' ||
      typeof newPassword !== 'string' ||
      newPassword.length < 8 ||
      Buffer.byteLength(newPassword) > 72
    ) {
      return fail(res, 400, 'Valid email, reset code, and new password (8-72 bytes) required');
    }
    const u = await User.findOne({ email: email.trim().toLowerCase() }).select('+resetToken +resetExpires +password');
    if (!u || !u.resetToken || u.resetToken !== token.trim().toUpperCase() || !u.resetExpires || u.resetExpires < new Date()) {
      return fail(res, 400, 'Invalid or expired reset code');
    }
    u.password = await bcrypt.hash(newPassword, 12);
    u.resetToken = null;
    u.resetExpires = null;
    await u.save();
    res.json({ ok: true, message: 'Password has been reset. You can now sign in.' });
  })
);

app.use('/api', apiLimiter, auth);

app.post(
  '/api/auth/change-password',
  wrap(async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    if (
      typeof currentPassword !== 'string' ||
      typeof newPassword !== 'string' ||
      newPassword.length < 8 ||
      Buffer.byteLength(newPassword) > 72
    ) {
      return fail(res, 400, 'New password must be 8-72 bytes');
    }
    const u = await User.findById(req.user.id).select('+password');
    if (!u || !(await bcrypt.compare(currentPassword, u.password))) {
      return fail(res, 401, 'Current password is incorrect');
    }
    u.password = await bcrypt.hash(newPassword, 12);
    await u.save();
    res.json({ ok: true, message: 'Password updated successfully' });
  })
);

app.post(
  '/api/auth/2fa/setup',
  wrap(async (req, res) => {
    const u = await User.findById(req.user.id).select('+twoFactorSecret +password');
    if (u.twoFactorEnabled) {
      if (typeof req.body?.password !== 'string' || !(await bcrypt.compare(req.body.password, u.password))) {
        return fail(res, 401, 'Current password required to reconfigure 2FA');
      }
    }
    const secret = generateSecret();
    u.twoFactorSecret = secret;
    await u.save();
    const otpauthUrl = generateURI({ issuer: 'CloudResolve', label: u.email, secret });
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl);
    res.json({ secret, qrDataUrl });
  })
);

app.post(
  '/api/auth/2fa/verify',
  wrap(async (req, res) => {
    const code = String(req.body.code || '').trim();
    const u = await User.findById(req.user.id).select('+twoFactorSecret');
    if (!u?.twoFactorSecret || !verifySync({ token: code, secret: u.twoFactorSecret }).valid) {
      return fail(res, 400, 'Invalid verification code');
    }
    u.twoFactorEnabled = true;
    await u.save();
    res.json({ ok: true, twoFactorEnabled: true });
  })
);

app.post(
  '/api/auth/2fa/disable',
  wrap(async (req, res) => {
    const u = await User.findById(req.user.id).select('+twoFactorSecret +password');
    const pwOk = typeof req.body?.password === 'string' && (await bcrypt.compare(req.body.password, u.password));
    const totpOk =
      typeof req.body?.totpCode === 'string' &&
      u.twoFactorSecret &&
      verifySync({ token: req.body.totpCode.trim(), secret: u.twoFactorSecret }).valid;
    if (!pwOk && !totpOk) {
      return fail(res, 401, 'Current password or valid 2FA code required to disable 2FA');
    }
    u.twoFactorEnabled = false;
    u.twoFactorSecret = null;
    await u.save();
    res.json({ ok: true, twoFactorEnabled: false });
  })
);

app.get(
  '/api/users',
  wrap(async (req, res) => {
    if (req.user.role !== 'admin') return fail(res, 403, 'Admin only');
    res.json(await User.find().select('name email role'));
  })
);

app.patch(
  '/api/users/:id',
  wrap(async (req, res) => {
    if (req.user.role !== 'admin' || req.params.id === req.user.id) {
      return fail(res, 403, 'Not permitted');
    }
    if (!['employee', 'engineer'].includes(req.body.role)) {
      return fail(res, 400, 'Invalid role');
    }
    const u = await User.findByIdAndUpdate(req.params.id, { role: req.body.role }, { new: true });
    if (!u) return fail(res, 404, 'User not found');
    res.json(u);
  })
);

app.get(
  '/api/settings',
  wrap(async (req, res) => {
    if (req.user.role !== 'admin') return fail(res, 403, 'Admin only');
    res.json(await getAutomationSettings());
  })
);

app.put(
  '/api/settings',
  wrap(async (req, res) => {
    if (req.user.role !== 'admin') return fail(res, 403, 'Admin only');
    const value = {
      autoAssignMap: req.body.autoAssignMap || {},
      autoEscalate: Boolean(req.body.autoEscalate),
      webhookUrl: String(req.body.webhookUrl || '').trim(),
      alertEmail: String(req.body.alertEmail || '').trim()
    };
    await Setting.findOneAndUpdate({ key: 'automation' }, { key: 'automation', value }, { upsert: true, new: true });
    res.json(value);
  })
);

app.post(
  '/api/settings/test-webhook',
  wrap(async (req, res) => {
    if (req.user.role !== 'admin') return fail(res, 403, 'Admin only');
    await sendExternalAlert('Test Alert', 'This is a test notification from CloudResolve.');
    res.json({ ok: true, message: 'Test alert dispatched' });
  })
);

app.get(
  '/api/notifications',
  wrap(async (req, res) => {
    const items = await Notification.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(30);
    const unreadCount = await Notification.countDocuments({ user: req.user.id, read: false });
    res.json({ items, unreadCount });
  })
);

app.patch(
  '/api/notifications/read',
  wrap(async (req, res) => {
    const filter = req.body?.id
      ? { _id: req.body.id, user: req.user.id }
      : { user: req.user.id, read: false };
    await Notification.updateMany(filter, { $set: { read: true } });
    res.json({ ok: true });
  })
);

const deleteIncidentFiles = (attachments = []) => {
  for (const att of attachments) {
    if (!att?.filename) continue;
    const fp = path.join(uploadsDir, path.basename(att.filename));
    try {
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch (err) {
      console.error('Failed to delete file:', err.message);
    }
  }
};

app.get(
  '/api/uploads/:filename',
  wrap(async (req, res) => {
    const safeName = path.basename(req.params.filename);
    const allowed = await Incident.findOne({ 'attachments.filename': safeName, ...scope(req.user) }).select('_id');
    if (!allowed) {
      const existsElsewhere = await Incident.exists({ 'attachments.filename': safeName });
      return fail(res, existsElsewhere ? 403 : 404, existsElsewhere ? 'Not permitted to access this attachment' : 'File not found');
    }
    const filePath = path.join(uploadsDir, safeName);
    if (!fs.existsSync(filePath)) return fail(res, 404, 'File not found');
    res.sendFile(filePath);
  })
);

const populate = (q) => q.populate('owner assignee', 'name email role');
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

app.get(
  '/api/incidents',
  wrap(async (req, res) => {
    const baseScope = scope(req.user);
    const now = new Date();

    const allScoped = await Incident.find(baseScope).select('status priority dueAt createdAt resolvedAt');
    const stats = {
      total: allScoped.length,
      open: 0,
      inProgress: 0,
      resolved: 0,
      closed: 0,
      overdue: 0,
      mttrHours: 0,
      slaCompliancePct: 100,
      byPriority: { Low: 0, Medium: 0, High: 0, Critical: 0 },
      trend: []
    };

    let mttrSum = 0;
    let mttrCount = 0;
    let slaMet = 0;
    let slaTotal = 0;

    const days = [];
    const trendMap = {};
    for (let d = 6; d >= 0; d--) {
      const dt = new Date(now.getTime() - d * 86400000).toISOString().slice(0, 10);
      days.push(dt);
      trendMap[dt] = { date: dt.slice(5), created: 0, resolved: 0 };
    }

    for (const item of allScoped) {
      if (item.status === 'Open') stats.open++;
      else if (item.status === 'In Progress') stats.inProgress++;
      else if (item.status === 'Resolved') stats.resolved++;
      else if (item.status === 'Closed') stats.closed++;
      if (item.priority in stats.byPriority) stats.byPriority[item.priority]++;
      if (['Open', 'In Progress'].includes(item.status) && item.dueAt && item.dueAt < now) {
        stats.overdue++;
      }
      if (item.resolvedAt && item.createdAt) {
        mttrSum += (item.resolvedAt - item.createdAt) / 3600000;
        mttrCount++;
        if (item.dueAt) {
          slaTotal++;
          if (item.resolvedAt <= item.dueAt) slaMet++;
        }
        const rDay = item.resolvedAt.toISOString().slice(0, 10);
        if (trendMap[rDay]) trendMap[rDay].resolved++;
      }
      if (item.createdAt) {
        const cDay = item.createdAt.toISOString().slice(0, 10);
        if (trendMap[cDay]) trendMap[cDay].created++;
      }
    }

    stats.mttrHours = mttrCount ? Number((mttrSum / mttrCount).toFixed(1)) : 0;
    stats.slaCompliancePct = slaTotal ? Math.round((slaMet / slaTotal) * 100) : 100;
    stats.trend = days.map((d) => trendMap[d]);

    const conditions = [baseScope];
    const { q, status, priority, overdue, assignedToMe, sort = 'new' } = req.query;
    if (typeof q === 'string' && q.trim()) {
      const rx = new RegExp(escapeRegex(q.trim()), 'i');
      conditions.push({ $or: [{ title: rx }, { description: rx }] });
    }
    if (statuses.includes(status)) conditions.push({ status });
    if (priorities.includes(priority)) conditions.push({ priority });
    if (overdue === 'true') {
      conditions.push({ status: { $in: ['Open', 'In Progress'] }, dueAt: { $lt: now } });
    }
    if (assignedToMe === 'true') {
      conditions.push({ assignee: req.user.id });
    }

    const filter = conditions.length > 1 ? { $and: conditions } : baseScope;
    const sortSpec =
      sort === 'old'
        ? { createdAt: 1 }
        : sort === 'priority'
          ? { priorityRank: -1, createdAt: -1 }
          : sort === 'due'
            ? { dueAt: 1 }
            : { createdAt: -1 };

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const total = await Incident.countDocuments(filter);
    const pages = Math.max(1, Math.ceil(total / limit));
    const items = await populate(
      Incident.find(filter)
        .sort(sortSpec)
        .skip((page - 1) * limit)
        .limit(limit)
    );

    res.json({ items, total, page, pages, stats });
  })
);

app.post(
  '/api/incidents/bulk',
  wrap(async (req, res) => {
    if (req.user.role !== 'admin') return fail(res, 403, 'Admin only');
    const { ids, action, value } = req.body;
    if (!Array.isArray(ids) || !ids.length) return fail(res, 400, 'Select at least one incident');

    if (action === 'delete') {
      const docs = await Incident.find({ _id: { $in: ids } }).select('attachments');
      for (const d of docs) deleteIncidentFiles(d.attachments);
      const r = await Incident.deleteMany({ _id: { $in: ids } });
      emitIncidentUpdate(null);
      return res.json({ ok: true, count: r.deletedCount });
    }

    if (action === 'assign') {
      const eng = value ? await User.findOne({ _id: value, role: 'engineer' }) : null;
      if (value && !eng) return fail(res, 400, 'Select a valid support engineer');
      const docs = await Incident.find({ _id: { $in: ids } });
      for (const i of docs) {
        i.assignee = eng ? eng._id : null;
        i.history.push({ action: eng ? `Bulk assigned to ${eng.name}` : 'Bulk unassigned', author: req.user.name });
        await i.save();
        if (eng) await notifyUser(eng.id, `You were assigned to incident: "${i.title}"`, i.id);
      }
      emitIncidentUpdate(null);
      return res.json({ ok: true, count: docs.length });
    }

    if (action === 'status') {
      if (!statuses.includes(value)) return fail(res, 400, 'Invalid status');
      const bulkNotes = typeof req.body.resolutionNotes === 'string' ? req.body.resolutionNotes.trim() : '';
      const docs = await Incident.find({ _id: { $in: ids } });
      if (['Resolved', 'Closed'].includes(value)) {
        const missingNotes = docs.some((d) => !d.resolutionNotes && !bulkNotes);
        if (missingNotes) {
          return fail(res, 400, 'Resolution notes required when bulk-resolving or closing incidents');
        }
      }
      for (const i of docs) {
        i.status = value;
        if (['Resolved', 'Closed'].includes(value)) {
          if (bulkNotes) i.resolutionNotes = bulkNotes;
          i.resolvedAt = new Date();
        } else {
          i.resolvedAt = null;
        }
        i.history.push({ action: `Bulk status changed to ${value}`, author: req.user.name });
        await i.save();
      }
      emitIncidentUpdate(null);
      return res.json({ ok: true, count: docs.length });
    }

    return fail(res, 400, 'Unsupported bulk action');
  })
);

const mapUploadedFiles = (files, userName) =>
  (files || []).map((f) => ({
    filename: f.filename,
    originalName: f.originalname,
    mimetype: f.mimetype,
    size: f.size,
    uploadedBy: userName
  }));

app.post(
  '/api/incidents',
  upload.array('attachments', 5),
  wrap(async (req, res) => {
    const { title, description, priority = 'Medium', category = 'Other' } = req.body;
    if (!priorities.includes(priority)) return fail(res, 400, 'Invalid priority');
    if (!categories.includes(category)) return fail(res, 400, 'Invalid category');
    const safePriority = priority;
    const safeCategory = category;
    const attachments = mapUploadedFiles(req.files, req.user.name);
    const history = [{ action: 'Incident created', author: req.user.name }];
    if (attachments.length) {
      history.push({ action: `Added ${attachments.length} attachment(s)`, author: req.user.name });
    }

    const cfg = await getAutomationSettings();
    let autoAssignee = null;
    const ruleUserId = cfg.autoAssignMap?.[safeCategory];
    if (ruleUserId) {
      const eng = await User.findOne({ _id: ruleUserId, role: 'engineer' });
      if (eng) {
        autoAssignee = eng._id;
        history.push({ action: `Auto-assigned to ${eng.name} (rule)`, author: 'System' });
      }
    }

    const i = await Incident.create({
      title,
      description,
      priority: safePriority,
      priorityRank: PRIORITY_RANK[safePriority],
      category: safeCategory,
      dueAt: computeDue(safePriority),
      owner: req.user.id,
      assignee: autoAssignee,
      attachments,
      history
    });

    if (autoAssignee && String(autoAssignee) !== req.user.id) {
      await notifyUser(autoAssignee, `Auto-assigned to incident: "${i.title}"`, i.id);
    }
    if (safePriority === 'Critical') {
      await sendExternalAlert('Critical Incident Reported', `"${i.title}" (${safeCategory}) reported by ${req.user.name}.`);
    }

    emitIncidentUpdate(i.id);
    res.status(201).json(i);
  })
);

app.get(
  '/api/incidents/:id',
  wrap(async (req, res) => {
    const i = await populate(Incident.findOne({ _id: req.params.id, ...scope(req.user) }));
    if (!i) return fail(res, 404, 'Incident not found');
    res.json(i);
  })
);

app.patch(
  '/api/incidents/:id',
  wrap(async (req, res) => {
    const i = await Incident.findOne({ _id: req.params.id, ...scope(req.user) });
    if (!i) return fail(res, 404, 'Incident not found');

    const admin = req.user.role === 'admin';
    const engineer = req.user.role === 'engineer' && String(i.assignee) === req.user.id;
    const fields = admin
      ? ['title', 'description', 'priority', 'category', 'status', 'assignee', 'resolutionNotes']
      : engineer
        ? ['status', 'resolutionNotes']
        : i.status === 'Open'
          ? ['title', 'description', 'priority', 'category']
          : [];

    if (!fields.length) return fail(res, 403, 'Not permitted');

    const nextStatus = fields.includes('status') && 'status' in req.body ? req.body.status : i.status;
    const nextNotes =
      fields.includes('resolutionNotes') && 'resolutionNotes' in req.body
        ? String(req.body.resolutionNotes || '').trim()
        : i.resolutionNotes;

    if (['Resolved', 'Closed'].includes(nextStatus) && !nextNotes) {
      return fail(res, 400, 'Resolution notes / post-mortem summary required when resolving or closing');
    }

    const oldAssigneeId = i.assignee ? String(i.assignee) : null;
    let assigneeChangedTo = null;
    const changes = [];

    for (const k of fields) {
      if (!(k in req.body)) continue;
      if (k === 'assignee') {
        const nextAssignee = req.body.assignee || null;
        if (nextAssignee && !(await User.exists({ _id: nextAssignee, role: 'engineer' }))) {
          return fail(res, 400, 'Select a support engineer');
        }
        if (String(nextAssignee || '') !== String(oldAssigneeId || '')) {
          const oldUser = oldAssigneeId ? await User.findById(oldAssigneeId).select('name') : null;
          const newUser = nextAssignee ? await User.findById(nextAssignee).select('name') : null;
          changes.push(newUser ? `Assigned to ${newUser.name}` : `Unassigned (was ${oldUser?.name || 'unknown'})`);
          assigneeChangedTo = nextAssignee;
        }
        i.assignee = nextAssignee;
      } else if (k === 'priority') {
        if (!priorities.includes(req.body.priority)) return fail(res, 400, 'Invalid priority');
        if (req.body.priority !== i.priority) {
          changes.push(`Priority changed from ${i.priority} to ${req.body.priority}`);
          i.priority = req.body.priority;
          i.priorityRank = PRIORITY_RANK[req.body.priority];
          i.dueAt = computeDue(req.body.priority, i.createdAt);
        }
      } else if (k === 'category') {
        if (!categories.includes(req.body.category)) return fail(res, 400, 'Invalid category');
        if (req.body.category !== i.category) {
          changes.push(`Category changed from ${i.category} to ${req.body.category}`);
          i.category = req.body.category;
        }
      } else if (k === 'status') {
        if (!statuses.includes(req.body.status)) return fail(res, 400, 'Invalid status');
        if (req.body.status !== i.status) {
          changes.push(`Status changed from ${i.status} to ${req.body.status}`);
          i.status = req.body.status;
          i.resolvedAt = ['Resolved', 'Closed'].includes(req.body.status) ? new Date() : null;
        }
      } else if (k === 'resolutionNotes') {
        if (nextNotes !== (i.resolutionNotes || '')) {
          changes.push('Resolution notes updated');
          i.resolutionNotes = nextNotes;
        }
      } else if (req.body[k] !== i[k]) {
        changes.push(`${k[0].toUpperCase() + k.slice(1)} updated`);
        i[k] = req.body[k];
      }
    }

    if (changes.length) {
      for (const action of changes) {
        i.history.push({ action, author: req.user.name });
      }
    } else {
      i.history.push({ action: 'Incident reviewed', author: req.user.name });
    }

    await i.save();

    if (assigneeChangedTo && assigneeChangedTo !== req.user.id) {
      await notifyUser(assigneeChangedTo, `You were assigned to incident: "${i.title}"`, i.id);
    }
    if (changes.some((c) => c.startsWith('Status changed'))) {
      if (String(i.owner) !== req.user.id) {
        await notifyUser(i.owner, `Incident "${i.title}" status updated to ${i.status}`, i.id);
      }
      if (i.assignee && String(i.assignee) !== req.user.id && String(i.assignee) !== String(i.owner)) {
        await notifyUser(i.assignee, `Incident "${i.title}" status updated to ${i.status}`, i.id);
      }
    }

    emitIncidentUpdate(i.id);
    res.json(await populate(Incident.findById(i.id)));
  })
);

app.post(
  '/api/incidents/:id/attachments',
  upload.array('attachments', 5),
  wrap(async (req, res) => {
    const i = await Incident.findOne({ _id: req.params.id, ...scope(req.user) });
    if (!i) return fail(res, 404, 'Incident not found');
    const files = mapUploadedFiles(req.files, req.user.name);
    if (!files.length) return fail(res, 400, 'No files uploaded');
    i.attachments.push(...files);
    i.history.push({ action: `Added ${files.length} attachment(s)`, author: req.user.name });
    await i.save();
    emitIncidentUpdate(i.id);
    res.json(await populate(Incident.findById(i.id)));
  })
);

app.delete(
  '/api/incidents/:id',
  wrap(async (req, res) => {
    if (req.user.role !== 'admin') return fail(res, 403, 'Admin only');
    const i = await Incident.findByIdAndDelete(req.params.id);
    if (!i) return fail(res, 404, 'Incident not found');
    deleteIncidentFiles(i.attachments);
    emitIncidentUpdate(req.params.id);
    res.json({ ok: true });
  })
);

app.post(
  '/api/incidents/:id/comments',
  wrap(async (req, res) => {
    const i = await Incident.findOne({ _id: req.params.id, ...scope(req.user) });
    if (!i) return fail(res, 404, 'Incident not found');
    if (typeof req.body.text !== 'string' || !req.body.text.trim()) {
      return fail(res, 400, 'Comment required');
    }
    i.comments.push({ text: req.body.text.trim(), author: req.user.name });
    i.history.push({ action: 'Comment added', author: req.user.name });
    await i.save();

    if (String(i.owner) !== req.user.id) {
      await notifyUser(i.owner, `${req.user.name} commented on "${i.title}"`, i.id);
    }
    if (i.assignee && String(i.assignee) !== req.user.id && String(i.assignee) !== String(i.owner)) {
      await notifyUser(i.assignee, `${req.user.name} commented on "${i.title}"`, i.id);
    }

    emitIncidentUpdate(i.id);
    res.json(await populate(Incident.findById(i.id)));
  })
);

app.use((e, _req, res, _next) => {
  console.error(e.message);
  if (e instanceof multer.MulterError || e.message?.startsWith('Unsupported file type')) {
    return fail(res, 400, e.message);
  }
  const status = e.code === 11000 ? 409 : ['ValidationError', 'CastError'].includes(e.name) ? 400 : 500;
  const msg =
    e.code === 11000
      ? 'Email already registered'
      : ['ValidationError', 'CastError'].includes(e.name)
        ? 'Invalid input'
        : 'Server error';
  fail(res, status, msg);
});

await mongoose.connect(process.env.MONGO_URI);
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  const email = process.env.ADMIN_EMAIL.toLowerCase();
  if (!(await User.exists({ email }))) {
    await User.create({
      name: 'Administrator',
      email,
      password: await bcrypt.hash(process.env.ADMIN_PASSWORD, 12),
      role: 'admin'
    });
  }
}

setInterval(() => {
  runAutoEscalation().catch((e) => console.error('Auto-escalation error:', e.message));
}, 60000).unref();

server.listen(process.env.PORT || 5000, () => console.log('CloudResolve API ready'));
