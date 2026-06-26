// ================================================================
//  app.js  –  PixelVault with admin panel + file uploads
// ================================================================

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const BINANCE_ACCOUNT = process.env.BINANCE_ACCOUNT || 'Send payment to Binance wallet/ID: 1234251655';
const MANUAL_PAYMENT_INSTRUCTIONS = process.env.MANUAL_PAYMENT_INSTRUCTIONS || 'Send the exact amount to the Binance account above and then wait for admin approval. After payment, the admin will unlock the media for you.';
const ADMIN_CONTACT = process.env.ADMIN_CONTACT || 'Contact admin at saidfarakhani@gmail.com after payment.';

const app = express();
app.use(cookieParser());

// ---------- Database (JSON) ----------
const DB_PATH = path.join(__dirname, 'db.json');
function readDB() {
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify({ users: {}, media: [], manualRequests: [] }, null, 2));
  }
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  if (!db.users) db.users = {};
  if (!db.media) db.media = [];
  if (!db.manualRequests) db.manualRequests = [];
  return db;
}
function writeDB(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

// ---------- File upload setup ----------
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, 'uploads');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, unique + path.extname(file.originalname));
  }
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } }); // 50MB

// Serve uploaded files statically
app.use('/uploads', express.static('uploads'));

// ---------- Middleware ----------
app.use(express.json());
app.use(cors());
app.use(express.urlencoded({ extended: false }));

// ---------- Admin authentication (simple password) ----------
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const ADMIN_COOKIE = 'pixelvault_admin';

function checkBasicAuth(req) {
  const auth = req.headers.authorization;
  if (!auth) return false;
  const parts = auth.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Basic') return false;
  const credentials = Buffer.from(parts[1], 'base64').toString('utf8');
  const [user, pass] = credentials.split(':');
  return pass === ADMIN_PASSWORD;
}

function adminAuth(req, res, next) {
  // cookie session check
  if (req.cookies && req.cookies[ADMIN_COOKIE] === '1') return next();
  // fallback to basic auth for API clients
  if (checkBasicAuth(req)) return next();
  // for browser, redirect to login page
  if (req.accepts('html')) {
    return res.redirect('/admin/login');
  }
  res.set('WWW-Authenticate', 'Basic realm="Admin Area"');
  return res.status(401).send('Authentication required');
}

// Helper to set admin cookie after successful login
function setAdminCookie(res) {
  // secure flag not set because likely running on http in dev
  res.cookie(ADMIN_COOKIE, '1', { httpOnly: true, maxAge: 24 * 60 * 60 * 1000 });
}

function clearAdminCookie(res) {
  res.clearCookie(ADMIN_COOKIE);
}

// ---------- Public API: get all media ----------
app.get('/api/media', (req, res) => {
  const db = readDB();
  res.json(db.media);
});

// ---------- Admin API (protected) ----------
// GET all media (admin)
app.get('/api/admin/media', adminAuth, (req, res) => {
  const db = readDB();
  res.json(db.media);
});

// POST new media (with file upload)
app.post('/api/admin/media', adminAuth, upload.single('file'), (req, res) => {
  const { title, description, price, type } = req.body;
  if (!title || !price || !type) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  const db = readDB();
  const newMedia = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    title,
    description: description || '',
    price: parseFloat(price),
    type: type, // 'image' or 'video'
    src: req.file ? `/uploads/${req.file.filename}` : null,
  };
  db.media.push(newMedia);
  writeDB(db);
  res.status(201).json(newMedia);
});

// PUT update media
app.put('/api/admin/media/:id', adminAuth, upload.single('file'), (req, res) => {
  const id = parseInt(req.params.id);
  const { title, description, price, type } = req.body;
  const db = readDB();
  const index = db.media.findIndex(m => m.id === id);
  if (index === -1) return res.status(404).json({ error: 'Media not found' });

  const updated = db.media[index];
  if (title) updated.title = title;
  if (description !== undefined) updated.description = description;
  if (price) updated.price = parseFloat(price);
  if (type) updated.type = type;
  if (req.file) {
    // delete old file if exists
    if (updated.src && updated.src.startsWith('/uploads/')) {
      const oldPath = path.join(__dirname, updated.src);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    }
    updated.src = `/uploads/${req.file.filename}`;
  }
  db.media[index] = updated;
  writeDB(db);
  res.json(updated);
});

// DELETE media
app.delete('/api/admin/media/:id', adminAuth, (req, res) => {
  const id = parseInt(req.params.id);
  const db = readDB();
  const index = db.media.findIndex(m => m.id === id);
  if (index === -1) return res.status(404).json({ error: 'Media not found' });
  // delete file
  const media = db.media[index];
  if (media.src && media.src.startsWith('/uploads/')) {
    const filePath = path.join(__dirname, media.src);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
  db.media.splice(index, 1);
  writeDB(db);
  res.json({ success: true });
});

// ---------- User status endpoint (used by front-end) ----------
app.get('/api/user-status', (req, res) => {
  const email = req.query.email;
  if (!email) return res.status(400).json({ error: 'Email required' });
  const db = readDB();
  const user = db.users[email] || { unlockedMedia: [], subscription: null, subscriptionExpiry: null };
  res.json({
    unlockedMedia: user.unlockedMedia || [],
    subscription: user.subscription,
    subscriptionExpiry: user.subscriptionExpiry,
  });
});

// ---------- Manual Binance payment endpoints ----------
app.post('/api/request-unlock', (req, res) => {
  const { mediaId, userEmail } = req.body;
  if (!mediaId || !userEmail) return res.status(400).json({ error: 'mediaId and userEmail are required' });
  const db = readDB();
  const media = db.media.find(m => m.id === mediaId);
  if (!media) return res.status(404).json({ error: 'Media not found' });

  const request = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    mediaId,
    userEmail,
    amount: media.price,
    status: 'pending',
    requestedAt: new Date().toISOString(),
  };
  db.manualRequests.push(request);
  writeDB(db);

  res.json({
    request,
    binanceAccount: BINANCE_ACCOUNT,
    instructions: MANUAL_PAYMENT_INSTRUCTIONS,
    contact: ADMIN_CONTACT,
    media,
  });
});

app.post('/api/confirm-unlock', adminAuth, (req, res) => {
  const { requestId } = req.body;
  if (!requestId) return res.status(400).json({ error: 'requestId is required' });
  const db = readDB();
  const manualRequest = db.manualRequests.find(r => r.id === parseInt(requestId));
  if (!manualRequest) return res.status(404).json({ error: 'Request not found' });
  if (manualRequest.status === 'approved') return res.status(400).json({ error: 'Request already approved' });

  manualRequest.status = 'approved';
  manualRequest.approvedAt = new Date().toISOString();

  if (!db.users[manualRequest.userEmail]) {
    db.users[manualRequest.userEmail] = { email: manualRequest.userEmail, unlockedMedia: [], subscription: null, subscriptionExpiry: null };
  }
  if (!db.users[manualRequest.userEmail].unlockedMedia.includes(manualRequest.mediaId)) {
    db.users[manualRequest.userEmail].unlockedMedia.push(manualRequest.mediaId);
  }
  writeDB(db);
  res.json({ success: true, manualRequest });
});

app.get('/api/admin/manual-requests', adminAuth, (req, res) => {
  const db = readDB();
  res.json(db.manualRequests);
});

// No webhook handler needed for manual payments
function handleWebhook(req, res) {
  res.status(404).send('Not found');
}

// ================================================================
//  FRONT‑END: Main Gallery (public)
// ================================================================
app.get('/', (req, res) => {
  // We inject the admin link and other features.
  // The front-end will fetch media from /api/media dynamically.
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PixelVault · Media Shop</title>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css" />
  <style>
    /* ===== styles (same as before, with minor additions for description) ===== */
    * { margin:0; padding:0; box-sizing:border-box; font-family: system-ui, sans-serif; }
    :root { --bg: #f8f9fc; --card: #fff; --text: #0f172a; --muted:#64748b; --accent:#4f46e5; }
    .dark { --bg: #0b1220; --card: #071022; --text: #e6eef8; --muted:#9fb0c8; --accent:#7c5cff; }
    body { background:var(--bg); color:var(--text); display:flex; justify-content:center; padding:2rem 1rem; }
    .app { max-width:1300px; width:100%; }
    .header { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1rem; margin-bottom:2rem; padding-bottom:1rem; border-bottom:2px solid #eef1f5; }
    .logo { font-size:1.8rem; font-weight:700; color:var(--text); }
    .logo i { color:var(--accent); margin-right:0.4rem; }
    .user-area { display:flex; align-items:center; gap:0.8rem; flex-wrap:wrap; }
    .user-area input { padding:0.5rem 1rem; border-radius:40px; border:1px solid #d1d9e6; font-size:0.95rem; }
    .user-area button { background:#4f46e5; color:white; border:none; padding:0.5rem 1.2rem; border-radius:40px; font-weight:600; cursor:pointer; }
    .user-area button:hover { background:#4338ca; }
    .admin-link { background:#f1f5f9; padding:0.4rem 1rem; border-radius:40px; color:#334155; text-decoration:none; font-size:0.9rem; }
    .admin-link:hover { background:#e2e8f0; }
    .info-banner { background:#fff; border-radius:20px; padding:1rem 1.8rem; margin-bottom:2rem; border:1px solid #e9edf4; display:flex; align-items:center; gap:1rem; flex-wrap:wrap; }
    .info-banner i { font-size:1.6rem; color:#4f46e5; background:#eef2ff; padding:0.5rem; border-radius:60px; }
    .subscription-plans { display:flex; gap:1.5rem; margin-bottom:2.5rem; flex-wrap:wrap; justify-content:center; }
    .plan-card { background:white; border-radius:24px; padding:1.5rem 2rem; border:1px solid #eef2f8; box-shadow:0 8px 24px rgba(0,0,0,0.04); flex:1 1 200px; text-align:center; }
    .plan-card h3 { font-size:1.4rem; margin-bottom:0.3rem; }
    .plan-card .price { font-size:2rem; font-weight:700; color:#0f172a; }
    .plan-card .price small { font-size:1rem; font-weight:400; color:#64748b; }
    .gallery { display:grid; grid-template-columns:repeat(auto-fill, minmax(280px,1fr)); gap:2rem 1.8rem; }
    .media-card { background:white; border-radius:24px; overflow:hidden; border:1px solid #eef2f8; transition:0.2s; display:flex; flex-direction:column; }
    .media-card:hover { transform:translateY(-4px); box-shadow:0 16px 32px rgba(0,0,0,0.06); }
    .media-preview { position:relative; width:100%; aspect-ratio:4/3; background:#f1f5f9; overflow:hidden; cursor:pointer; }
    .media-preview img, .media-preview video { width:100%; height:100%; object-fit:cover; display:block; }
    .lock-overlay { position:absolute; inset:0; background:rgba(15,23,42,0.5); backdrop-filter:blur(2px); display:flex; flex-direction:column; align-items:center; justify-content:center; color:white; padding:1rem; text-align:center; }
    .lock-overlay i { font-size:2.6rem; margin-bottom:0.4rem; }
    .lock-overlay .price-tag { background:rgba(0,0,0,0.5); padding:0.35rem 1.2rem; border-radius:60px; font-weight:600; font-size:1rem; border:1px solid rgba(255,255,255,0.15); }
    .lock-overlay.unlocked { background:rgba(34,197,94,0.2); backdrop-filter:blur(0px); }
    .lock-overlay.unlocked i { color:#22c55e; }
    .card-footer { padding:1rem 1.2rem 1.2rem; display:flex; flex-direction:column; gap:0.5rem; }
    .card-header { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; }
    .media-title { font-weight:600; color:#0f172a; font-size:1.05rem; }
    .media-description { font-size:0.9rem; color:#475569; margin:0.2rem 0; }
    .media-type { font-size:0.75rem; background:#eef2f6; padding:0.2rem 0.7rem; border-radius:40px; color:#334155; }
    .unlock-btn { background:#4f46e5; border:none; color:white; font-weight:600; padding:0.6rem 1.2rem; border-radius:60px; font-size:0.9rem; cursor:pointer; transition:0.15s; display:inline-flex; align-items:center; gap:0.5rem; box-shadow:0 4px 10px rgba(79,70,229,0.25); align-self:flex-start; }
    .unlock-btn:hover { background:#4338ca; transform:scale(1.02); }
    .unlock-btn.unlocked { background:#22c55e; box-shadow:0 4px 12px rgba(34,197,94,0.25); }
    .unlock-btn.unlocked:hover { background:#16a34a; }
    .status-badge { background:#f1f5f9; padding:0.3rem 1rem; border-radius:40px; font-size:0.85rem; color:#475569; }
    .status-badge.active { background:#dcfce7; color:#166534; }
    .modal-overlay { position:fixed; inset:0; background:rgba(0,0,0,0.5); backdrop-filter:blur(6px); display:flex; justify-content:center; align-items:center; z-index:1000; padding:1.5rem; opacity:0; visibility:hidden; transition:0.2s; }
    .modal-overlay.active { opacity:1; visibility:visible; }
    .modal-box { background:white; max-width:440px; width:100%; border-radius:32px; padding:2rem; box-shadow:0 40px 80px rgba(0,0,0,0.3); text-align:center; transform:scale(0.95); transition:0.2s; }
    .modal-overlay.active .modal-box { transform:scale(1); }
    .modal-box i { font-size:3rem; color:#4f46e5; background:#eef2ff; padding:0.8rem; border-radius:80px; margin-bottom:0.5rem; }
    .modal-box h3 { font-size:1.5rem; margin:0.5rem 0 0.3rem; }
    .modal-box .price-display { font-size:2rem; font-weight:700; margin:0.5rem 0 1rem; }
    .modal-actions { display:flex; flex-direction:column; gap:0.7rem; margin-top:1.8rem; }
    .btn-primary { background:#4f46e5; border:none; color:white; font-weight:600; padding:0.9rem; border-radius:60px; font-size:1rem; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:0.6rem; }
    .btn-primary:hover { background:#4338ca; }
    .btn-secondary { background:transparent; border:1px solid #d1d9e6; color:#334155; font-weight:500; padding:0.7rem; border-radius:60px; font-size:0.95rem; cursor:pointer; }
    .btn-secondary:hover { background:#f1f5f9; }
    .empty-state { grid-column:1/-1; text-align:center; padding:3rem; color:#64748b; }
    @media (max-width:500px) { .header { flex-direction:column; align-items:start; } .subscription-plans { flex-direction:column; align-items:stretch; } }
  </style>
</head>
<body>
<div class="app">
  <header class="header">
    <div class="logo"><i class="fas fa-lock"></i> PixelVault</div>
    <div class="user-area">
      <input type="email" id="userEmail" placeholder="Your email" value="demo@example.com" />
      <button id="setEmailBtn"><i class="fas fa-user"></i> Set</button>
      <span id="statusBadge" class="status-badge">Not subscribed</span>
      <a href="/admin" class="admin-link"><i class="fas fa-cog"></i> Admin</a>

      <button id="themeToggle" class="admin-link" style="margin-left:0.6rem;"><i class="fas fa-moon"></i> Theme</button>
    </div>
  </header>

  <div class="subscription-plans">
    <div class="plan-card" style="flex:1 1 100%;">
      <h3>Manual Unlock</h3>
      <div class="price">Pay per unlock</div>
      <p style="color:#64748b; margin:0.5rem 0;">Send the unlock fee manually to the Binance account shown after requesting unlock.</p>
    </div>
  </div>

  <div class="info-banner">
    <i class="fas fa-eye"></i>
    <p><strong>Pay‑per‑view</strong> · click <i class="fas fa-lock" style="color:#4f46e5;"></i> <strong>Unlock</strong> to request manual Binance payment instructions.</p>
  </div>

  <div id="galleryContainer" class="gallery"></div>
</div>

<div id="paymentModal" class="modal-overlay">
  <div class="modal-box">
    <i class="fas fa-coins"></i>
    <h3>Manual Payment Instructions</h3>
    <p id="modalMessage">Follow the instructions shown after requesting unlock.</p>
    <div class="modal-actions">
      <button class="btn-primary" id="modalConfirmBtn"><i class="fas fa-check"></i> Got it</button>
      <button class="btn-secondary" id="modalCancelBtn">Cancel</button>
    </div>
  </div>
</div>

<script>
  // ---------- Front‑end JavaScript ----------
  const API_BASE = '/api';
  let currentEmail = new URLSearchParams(window.location.search).get('email') || localStorage.getItem('userEmail') || 'demo@example.com';
  document.getElementById('userEmail').value = currentEmail;

  let mediaItems = [];
  let unlockedMedia = [];
  let subscription = null;
  let subscriptionExpiry = null;

  const gallery = document.getElementById('galleryContainer');
  const statusBadge = document.getElementById('statusBadge');
  const modal = document.getElementById('paymentModal');
  const modalMessage = document.getElementById('modalMessage');
  const modalConfirmBtn = document.getElementById('modalConfirmBtn');
  const modalCancelBtn = document.getElementById('modalCancelBtn');
  const setEmailBtn = document.getElementById('setEmailBtn');
  const emailInput = document.getElementById('userEmail');

  async function fetchMedia() {
    try {
      const res = await fetch('/api/media');
      mediaItems = await res.json();
      renderGallery();
    } catch (err) { console.error('Failed to load media', err); }
  }

  function setEmail(email) {
    currentEmail = email;
    localStorage.setItem('userEmail', email);
    const url = new URL(window.location);
    url.searchParams.set('email', email);
    window.history.replaceState({}, '', url);
    fetchUserStatus();
  }

  async function fetchUserStatus() {
    if (!currentEmail) return;
    try {
      const res = await fetch(API_BASE + '/user-status?email=' + encodeURIComponent(currentEmail));
      const data = await res.json();
      unlockedMedia = data.unlockedMedia || [];
      subscription = data.subscription;
      subscriptionExpiry = data.subscriptionExpiry;
      updateStatusBadge();
      renderGallery();
    } catch (err) { console.error(err); }
  }

  function updateStatusBadge() {
    if (subscription && subscriptionExpiry && new Date(subscriptionExpiry) > new Date()) {
      statusBadge.textContent = \`✅ \${subscription.charAt(0).toUpperCase() + subscription.slice(1)} active\`;
      statusBadge.className = 'status-badge active';
    } else {
      statusBadge.textContent = '🔒 Not subscribed';
      statusBadge.className = 'status-badge';
    }
  }

  function isMediaUnlocked(mediaId) {
    if (subscription && subscriptionExpiry && new Date(subscriptionExpiry) > new Date()) return true;
    return unlockedMedia.includes(mediaId);
  }

  function renderGallery() {
    gallery.innerHTML = '';
    if (mediaItems.length === 0) {
      gallery.innerHTML = '<div class="empty-state">No media available. <a href="/admin">Add some</a> in the admin panel.</div>';
      return;
    }
    mediaItems.forEach(item => {
      const unlocked = isMediaUnlocked(item.id);
      const card = document.createElement('div');
      card.className = 'media-card';

      const previewDiv = document.createElement('div');
      previewDiv.className = 'media-preview';
      let mediaEl;
      if (item.type === 'video') {
        mediaEl = document.createElement('video');
        mediaEl.src = item.src;
        mediaEl.muted = true;
        mediaEl.loop = true;
        mediaEl.playsInline = true;
        mediaEl.preload = 'metadata';
      } else {
        mediaEl = document.createElement('img');
        mediaEl.src = item.src || 'https://via.placeholder.com/400x300?text=No+Image';
        mediaEl.alt = item.title;
        mediaEl.loading = 'lazy';
      }
      mediaEl.style.width = '100%';
      mediaEl.style.height = '100%';
      mediaEl.style.objectFit = 'cover';

      const overlay = document.createElement('div');
      overlay.className = 'lock-overlay' + (unlocked ? ' unlocked' : '');
      overlay.innerHTML = unlocked
        ? '<i class="fas fa-check-circle"></i><span>Unlocked</span>'
        : '<i class="fas fa-lock"></i><span class="price-tag">$' + item.price.toFixed(2) + '</span>';

      previewDiv.appendChild(mediaEl);
      previewDiv.appendChild(overlay);

      const footer = document.createElement('div');
      footer.className = 'card-footer';

      const header = document.createElement('div');
      header.className = 'card-header';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'media-title';
      titleSpan.textContent = item.title;
      const typeSpan = document.createElement('span');
      typeSpan.className = 'media-type';
      typeSpan.textContent = item.type === 'video' ? '🎬 video' : '🖼️ image';
      header.appendChild(titleSpan);
      header.appendChild(typeSpan);

      const desc = document.createElement('div');
      desc.className = 'media-description';
      desc.textContent = item.description || '';

      const unlockBtn = document.createElement('button');
      unlockBtn.className = 'unlock-btn' + (unlocked ? ' unlocked' : '');
      unlockBtn.innerHTML = unlocked ? '<i class="fas fa-check-circle"></i> Unlocked' : '<i class="fas fa-lock"></i> Unlock ($' + item.price.toFixed(2) + ')';
      unlockBtn.addEventListener('click', (e) => { e.stopPropagation(); if (!unlocked) handleUnlockClick(item); });
      previewDiv.addEventListener('click', () => { if (!unlocked) handleUnlockClick(item); });

      footer.appendChild(header);
      if (item.description) footer.appendChild(desc);
      footer.appendChild(unlockBtn);
      card.appendChild(previewDiv);
      card.appendChild(footer);
      gallery.appendChild(card);
    });
  }

  async function handleUnlockClick(item) {
    if (!currentEmail) { alert('Please set your email first.'); return; }
    try {
      const response = await fetch(API_BASE + '/request-unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaId: item.id, userEmail: currentEmail }),
      });
      const data = await response.json();
      if (data.request) {
        modalMessage.innerHTML = 'Payment amount: <strong>$' + item.price.toFixed(2) + '</strong><br /><br />Send payment to:<br /><strong>' + data.binanceAccount + '</strong><br /><br />' + data.instructions + '<br /><br />Received. I can’t process payments, but noted that the Binance ID is <strong>1234251655</strong>.<br /><br />After payment, contact admin at <strong>' + data.contact + '</strong> and provide this request ID: <strong>' + data.request.id + '</strong>';
        modalConfirmBtn.onclick = () => modal.classList.remove('active');
        modal.classList.add('active');
      } else {
        alert('Error: ' + (data.error || 'Unknown error'));
      }
    } catch (err) { alert('Network error: ' + err.message); }
  }



  setEmailBtn.addEventListener('click', () => {
    const email = emailInput.value.trim();
    if (email) setEmail(email);
  });
  emailInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') setEmailBtn.click(); });

  modalCancelBtn.addEventListener('click', () => modal.classList.remove('active')); 
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('active'); });

  // Handle URL params
  const params = new URLSearchParams(window.location.search);
  if (params.has('unlock_success')) {
    const email = params.get('email');
    if (email) setEmail(email);
    setTimeout(fetchUserStatus, 2000);
    const url = new URL(window.location);
    url.search = '';
    window.history.replaceState({}, '', url);
  } else {
    fetchMedia();
    fetchUserStatus();
  }

  // theme handling
  const themeToggle = document.getElementById('themeToggle');
  function applyTheme(t) {
    if (t === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    localStorage.setItem('pv_theme', t);
    themeToggle.innerHTML = t === 'dark' ? '<i class="fas fa-sun"></i> Light' : '<i class="fas fa-moon"></i> Dark';
  }
  const savedTheme = localStorage.getItem('pv_theme') || 'light';
  applyTheme(savedTheme);
  themeToggle.addEventListener('click', () => applyTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark'));
</script>
</body>
</html>`;
  res.send(html);
});

// Admin login routes
app.get('/admin/login', (req, res) => {
  const error = req.query.error ? '<div style="color:#ef4444;margin-bottom:8px;">Invalid password</div>' : '';
  const loginHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Admin Login</title>
  <style>body{font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;background:#f3f4f6} .box{background:white;padding:24px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,0.06);width:320px} input{width:100%;padding:0.6rem;border-radius:8px;border:1px solid #e2e8f0;margin-bottom:0.8rem} button{background:#4f46e5;color:#fff;padding:0.6rem 1rem;border-radius:8px;border:none;width:100%}</style>
</head>
<body>
  <div class="box">
    <h2>Admin Login</h2>
    ${error}
    <form method="POST" action="/admin/login">
      <input name="password" type="password" placeholder="Password" required />
      <button type="submit">Sign in</button>
    </form>
  </div>
</body>
</html>`;
  res.send(loginHtml);
});

app.post('/admin/login', (req, res) => {
  const pass = req.body.password || '';
  if (pass === ADMIN_PASSWORD) {
    setAdminCookie(res);
    return res.redirect('/admin');
  }
  return res.redirect('/admin/login?error=1');
});

app.get('/admin/logout', (req, res) => {
  clearAdminCookie(res);
  res.redirect('/admin/login');
});

// ================================================================
//  ADMIN PANEL (separate page)
// ================================================================
app.get('/admin', adminAuth, (req, res) => {
  const adminHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Admin – PixelVault</title>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css">
  <style>
    :root { --bg: #f8f9fc; --card: #fff; --text: #0f172a; --muted:#64748b; --accent:#4f46e5; }
    .dark { --bg: #0b1220; --card: #071022; --text: #e6eef8; --muted:#9fb0c8; --accent:#7c5cff; }
    body { font-family: system-ui; background:var(--bg); color:var(--text); padding:2rem; }
    .container { max-width:800px; margin:0 auto; background:var(--card); border-radius:24px; padding:2rem; box-shadow:0 8px 24px rgba(0,0,0,0.05); }
    h1 { display:flex; align-items:center; gap:0.5rem; }
    .form-group { margin-bottom:1.2rem; }
    label { display:block; font-weight:600; margin-bottom:0.3rem; }
    input, select, textarea { width:100%; padding:0.5rem 1rem; border:1px solid #d1d9e6; border-radius:12px; font-size:1rem; }
    textarea { min-height:60px; }
    .btn { background:#4f46e5; color:white; border:none; padding:0.6rem 1.5rem; border-radius:60px; font-weight:600; cursor:pointer; }
    .btn:hover { background:#4338ca; }
    .btn-danger { background:#ef4444; }
    .btn-danger:hover { background:#dc2626; }
    .media-list { margin-top:2rem; }
    .media-item { display:flex; justify-content:space-between; align-items:center; padding:0.5rem 0; border-bottom:1px solid #eef2f8; }
    .media-item .info { flex:1; }
    .media-item .actions button { margin-left:0.5rem; }
    .file-input-wrapper { background:#f1f5f9; padding:1rem; border-radius:12px; border:1px dashed #94a3b8; }
    .file-input-wrapper input[type="file"] { width:100%; padding:0.5rem; }
  </style>
</head>
<body>
<div class="container">
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
    <h1><i class="fas fa-cog"></i> Admin Panel</h1>
    <div>
      <a href="/admin/logout" class="btn" style="background:#ef4444;margin-right:8px;">Logout</a>
      <button id="adminThemeToggle" class="btn" style="background:#94a3b8;">Toggle Theme</button>
    </div>
  </div>
  <p style="color:#64748b;">Add, edit or remove media items. Use the form below.</p>
  <hr style="margin:1.5rem 0;">

  <form id="mediaForm" enctype="multipart/form-data">
    <input type="hidden" id="editId" value="">
    <div class="form-group">
      <label>Title *</label>
      <input type="text" id="title" required>
    </div>
    <div class="form-group">
      <label>Description</label>
      <textarea id="description"></textarea>
    </div>
    <div class="form-group">
      <label>Price (USD) *</label>
      <input type="number" id="price" step="0.01" min="0.5" required>
    </div>
    <div class="form-group">
      <label>Type *</label>
      <select id="type" required>
        <option value="image">Image</option>
        <option value="video">Video</option>
      </select>
    </div>
    <div class="form-group file-input-wrapper">
      <label>Upload file (image or video) *</label>
      <input type="file" id="fileInput" accept="image/*,video/*" required>
      <small style="color:#64748b;">Max 50MB</small>
    </div>
    <button type="submit" class="btn"><i class="fas fa-save"></i> Save Media</button>
    <button type="button" id="cancelEdit" class="btn" style="background:#94a3b8; margin-left:0.5rem; display:none;">Cancel</button>
  </form>

  <div class="media-list" id="mediaList">
    <h3>Current Media</h3>
    <div id="itemsContainer"></div>
  </div>
  <p><a href="/" style="color:#4f46e5;">← Back to gallery</a></p>
</div>
<script>
  // admin theme handling
  const adminThemeToggle = document.getElementById('adminThemeToggle');
  function applyAdminTheme(t) {
    if (t === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    localStorage.setItem('pv_theme', t);
    adminThemeToggle.textContent = t === 'dark' ? 'Light' : 'Dark';
  }
  const savedAdminTheme = localStorage.getItem('pv_theme') || 'light';
  applyAdminTheme(savedAdminTheme);
  adminThemeToggle.addEventListener('click', () => applyAdminTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark'));

  const form = document.getElementById('mediaForm');
  const titleInput = document.getElementById('title');
  const descInput = document.getElementById('description');
  const priceInput = document.getElementById('price');
  const typeInput = document.getElementById('type');
  const fileInput = document.getElementById('fileInput');
  const editId = document.getElementById('editId');
  const cancelBtn = document.getElementById('cancelEdit');
  const itemsContainer = document.getElementById('itemsContainer');

  async function loadMedia() {
    const res = await fetch('/api/admin/media');
    const items = await res.json();
    itemsContainer.innerHTML = '';
    if (items.length === 0) {
      itemsContainer.innerHTML = '<p>No media yet.</p>';
      return;
    }
    items.forEach(item => {
      const div = document.createElement('div');
      div.className = 'media-item';
      div.innerHTML = \`
        <div class="info">
          <strong>\${item.title}</strong>
          <span style="color:#64748b;"> – $\${item.price.toFixed(2)}</span>
          <span style="background:#eef2f6; padding:0.1rem 0.6rem; border-radius:20px; font-size:0.8rem;">\${item.type}</span>
          <div style="font-size:0.85rem; color:#475569;">\${item.description || ''}</div>
        </div>
        <div class="actions">
          <button class="btn" style="padding:0.3rem 0.8rem; font-size:0.8rem;" onclick="editItem(\${item.id})"><i class="fas fa-edit"></i></button>
          <button class="btn btn-danger" style="padding:0.3rem 0.8rem; font-size:0.8rem;" onclick="deleteItem(\${item.id})"><i class="fas fa-trash"></i></button>
        </div>
      \`;
      itemsContainer.appendChild(div);
    });
  }

  window.editItem = async (id) => {
    const res = await fetch('/api/admin/media');
    const items = await res.json();
    const item = items.find(m => m.id === id);
    if (!item) return;
    titleInput.value = item.title;
    descInput.value = item.description || '';
    priceInput.value = item.price;
    typeInput.value = item.type;
    editId.value = item.id;
    cancelBtn.style.display = 'inline-block';
    // clear file input (optional)
    fileInput.value = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  window.deleteItem = async (id) => {
    if (!confirm('Delete this media?')) return;
    await fetch('/api/admin/media/' + id, { method: 'DELETE' });
    loadMedia();
  };

  cancelBtn.addEventListener('click', () => {
    form.reset();
    editId.value = '';
    cancelBtn.style.display = 'none';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = editId.value;
    const formData = new FormData();
    formData.append('title', titleInput.value);
    formData.append('description', descInput.value);
    formData.append('price', priceInput.value);
    formData.append('type', typeInput.value);
    if (fileInput.files[0]) {
      formData.append('file', fileInput.files[0]);
    }

    const url = id ? '/api/admin/media/' + id : '/api/admin/media';
    const method = id ? 'PUT' : 'POST';

    const res = await fetch(url, {
      method,
      body: formData,
    });
    if (res.ok) {
      form.reset();
      editId.value = '';
      cancelBtn.style.display = 'none';
      loadMedia();
    } else {
      const err = await res.text();
      alert('Error: ' + err);
    }
  });

  loadMedia();
</script>
</body>
</html>`;
  res.send(adminHtml);
});

// ---------- Start server ----------
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 PixelVault running at http://localhost:${PORT}`);
  console.log(`🔐 Admin password: ${ADMIN_PASSWORD}`);
});