require('dotenv').config();

const express    = require('express');
const cors       = require('cors');
const fs         = require('fs');
const path       = require('path');
const https      = require('https');
const crypto     = require('crypto');
const nodemailer = require('nodemailer');

const app = express();

app.use('/api/payment/webhook', express.raw({ type: 'application/json' }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cors());

// ─── Config ───────────────────────────────────────────────────────────────────
const PORT            = process.env.PORT            || 3000;
const BASE_URL        = process.env.BASE_URL        || `http://localhost:${PORT}`;
const PAYSTACK_SECRET = process.env.PAYSTACK_SECRET_KEY || '';
const COURSE_PASSWORD = process.env.COURSE_PASSWORD || 'vittorio2024';
const ADMIN_SECRET    = process.env.ADMIN_SECRET    || 'admin';
const USE_PAYSTACK    = PAYSTACK_SECRET.length > 10;

const OPAY_ACCOUNT    = process.env.OPAY_ACCOUNT_NUMBER || '0000000000';
const OPAY_NAME       = process.env.OPAY_ACCOUNT_NAME   || 'Course Admin';
const OPAY_BANK       = process.env.OPAY_BANK_NAME      || 'OPay';
const WHATSAPP_NUM    = process.env.WHATSAPP_NUMBER      || '';

// Card/USSD go via Paystack (fees included in amount)
const AMOUNTS = { card: 3055685, ussd: 3000000 };
// Bank transfer is exactly ₦30,000 — no fees
const TRANSFER_AMOUNT_NAIRA = 30000;

const DB_DIR      = process.env.DATA_DIR || __dirname;
const DB_FILE     = path.join(DB_DIR, 'database.json');
const UPLOADS_DIR = path.join(DB_DIR, 'uploads');
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// ─── Database ─────────────────────────────────────────────────────────────────
function readDB() {
  try {
    if (!fs.existsSync(DB_FILE)) return { users:{}, progress:{}, notes:{}, comments:{}, assignments:{}, payments:{}, transfers:{} };
    const d = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!d.assignments) d.assignments = {};
    if (!d.payments)    d.payments    = {};
    if (!d.transfers)   d.transfers   = {};
    return d;
  } catch { return { users:{}, progress:{}, notes:{}, comments:{}, assignments:{}, payments:{}, transfers:{} }; }
}
function writeDB(d) {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(d, null, 2), 'utf8'); } catch {}
}

// ─── Email ────────────────────────────────────────────────────────────────────
const mailer = nodemailer.createTransport({
  host:   process.env.SMTP_HOST || 'smtp.ethereal.email',
  port:   parseInt(process.env.SMTP_PORT || '587'),
  secure: process.env.SMTP_SECURE === 'true',
  auth:   { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});

async function sendReceiptEmail(name, email, method, reference, amountKobo) {
  const amountNaira = (amountKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 });
  const fee    = method === 'card' ? '₦556.85' : '₦0.00';
  const course = '₦30,000.00';
  const date   = new Date().toLocaleString('en-NG', { dateStyle: 'full', timeStyle: 'short' });
  const methodLabel = method === 'card' ? 'Debit Card' : method === 'transfer' ? 'Bank Transfer (Opay)' : 'USSD';

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f5f5f7;padding:32px 16px}
.wrap{max-width:560px;margin:0 auto;background:#fff;border-radius:24px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,.10)}
.hd{background:#1d1d1f;padding:40px;text-align:center}
.hd-pill{display:inline-block;background:#e8251a;color:#fff;font-size:10px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;padding:5px 14px;border-radius:100px;margin-bottom:18px}
.hd h1{font-size:24px;font-weight:900;color:#f5f5f7;letter-spacing:-.02em;margin-bottom:6px}
.hd p{font-size:12px;color:#8e8e93}
.bd{padding:40px}
.greeting{font-size:17px;font-weight:700;color:#1d1d1f;margin-bottom:8px}
.intro{font-size:13.5px;color:#6e6e73;line-height:1.65;margin-bottom:28px}
.ok-badge{display:inline-flex;align-items:center;gap:6px;background:#e9f9ef;color:#1a8a4f;font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;padding:6px 14px;border-radius:100px;margin-bottom:26px}
.box{background:#f5f5f7;border-radius:16px;padding:22px 26px;margin-bottom:22px}
.row{display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid #e0e0e0;font-size:13px}
.row:last-child{border:none;padding-bottom:0;font-size:15px;font-weight:800;color:#1d1d1f}
.row span{color:#6e6e73}.row strong{color:#1d1d1f;font-weight:700}
.amt{color:#e8251a;font-size:16px}
.ref{text-align:center;font-size:10px;color:#8e8e93;letter-spacing:.05em;margin-bottom:26px}
.dark-box{background:#1d1d1f;border-radius:16px;padding:22px 26px;margin-bottom:28px}
.dk-title{font-size:9.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#8e8e93;margin-bottom:16px}
.dk-row{display:flex;gap:14px;align-items:flex-start;margin-bottom:12px}
.dk-row:last-child{margin-bottom:0}
.dk-label{font-size:11px;color:#8e8e93;min-width:110px;padding-top:1px}
.dk-val{font-size:13px;font-weight:700;color:#f5f5f7}
.dk-val a{color:#ff453a;text-decoration:none}
.cta{display:block;text-align:center;background:#e8251a;color:#fff;text-decoration:none;padding:16px 32px;border-radius:100px;font-size:14px;font-weight:800;letter-spacing:.01em;margin-bottom:28px}
.note{font-size:12px;color:#8e8e93;text-align:center;line-height:1.7}
.ft{border-top:1px solid #f0f0f0;padding:20px 40px;text-align:center}
.ft p{font-size:11px;color:#aaa;line-height:1.8}
</style></head><body>
<div class="wrap">
  <div class="hd">
    <div class="hd-pill">AI For UI/UX Designers</div>
    <h1>Payment Confirmed ✓</h1>
    <p>Cohort 2 · by @0xvittorio</p>
  </div>
  <div class="bd">
    <div class="greeting">Hi ${name} 👋</div>
    <p class="intro">Your payment has been verified and your Cohort 2 seat is confirmed. Here is your official receipt and portal access — keep this email safe.</p>
    <div class="ok-badge">✓ &nbsp;Seat Confirmed</div>
    <div class="box">
      <div class="row"><span>Course Access (Cohort 2)</span><strong>${course}</strong></div>
      <div class="row"><span>Processing Fee</span><strong>${fee}</strong></div>
      <div class="row"><span>Payment Method</span><strong>${methodLabel}</strong></div>
      <div class="row"><span>Date</span><strong>${date}</strong></div>
      <div class="row"><span>Total Paid</span><span class="amt">₦${amountNaira}</span></div>
    </div>
    <p class="ref">Reference: <strong>${reference}</strong></p>
    <div class="dark-box">
      <div class="dk-title">🔑 Your Portal Access</div>
      <div class="dk-row"><span class="dk-label">Portal Link</span><span class="dk-val"><a href="${BASE_URL}/portal.html">${BASE_URL}/portal.html</a></span></div>
      <div class="dk-row"><span class="dk-label">Password</span><span class="dk-val">${COURSE_PASSWORD}</span></div>
      <div class="dk-row"><span class="dk-label">Your Name</span><span class="dk-val">${name}</span></div>
    </div>
    <a class="cta" href="${BASE_URL}/portal.html">Enter Course Portal →</a>
    <p class="note">Questions? DM <strong>@0xvittorio</strong> on WhatsApp.<br>We're excited to have you in Cohort 2!</p>
  </div>
  <div class="ft"><p>© 2026 AI For UI/UX Designers · by <strong>@0xvittorio</strong><br>Automated payment receipt — please keep for your records.</p></div>
</div></body></html>`;

  const text = `Hi ${name},\n\nYour payment is confirmed — Cohort 2 seat secured!\n\nRECEIPT\nCourse: ${course}\nFee: ${fee} | Method: ${methodLabel}\nDate: ${date} | Total: ₦${amountNaira}\nRef: ${reference}\n\nPORTAL\nLink: ${BASE_URL}/portal.html\nPassword: ${COURSE_PASSWORD}\n\n— AI For UI/UX Designers`;

  fs.appendFileSync(path.join(__dirname, 'sent_emails.txt'),
    `\n\n=== ${date} | TO: ${email} | REF: ${reference} ===\n${text}\n`, 'utf8');

  try {
    const info = await mailer.sendMail({
      from:    process.env.EMAIL_FROM || '"AI For UI/UX" <noreply@aiuiux.co>',
      to:      email,
      subject: `✓ Payment Confirmed — AI For UI/UX Cohort 2`,
      text, html
    });
    const preview = nodemailer.getTestMessageUrl(info);
    if (preview) console.log(`\n📧 EMAIL PREVIEW → ${preview}\n`);
    else console.log(`[EMAIL] Sent to ${email}`);
    return { sent: true, preview };
  } catch (e) {
    console.error('[EMAIL]', e.message);
    return { sent: false };
  }
}

// ─── Paystack helper ──────────────────────────────────────────────────────────
function paystackRequest(method, endpoint, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = https.request({
      hostname: 'api.paystack.co', path: endpoint, method,
      headers: {
        Authorization: `Bearer ${PAYSTACK_SECRET}`,
        'Content-Type': 'application/json',
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {})
      }
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// ─── Static files ─────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, './')));

// =============================================================================
// PAYMENT SIMULATOR PAGE (card/ussd, only when no Paystack keys)
// =============================================================================
app.get('/pay-simulator', (req, res) => {
  const { ref, name, email, method, amount } = req.query;
  const amtNaira = amount ? (parseInt(amount) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 }) : '30,000.00';
  const methodLabel = method === 'card' ? 'Debit Card' : 'USSD';

  res.send(`<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Paystack Checkout</title>
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Poppins',sans-serif;background:#011b33;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}
.card{background:#fff;border-radius:20px;width:100%;max-width:400px;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.4);animation:pop .4s cubic-bezier(.34,1.56,.64,1)}
@keyframes pop{from{transform:scale(.88);opacity:0}to{transform:scale(1);opacity:1}}
.hd{background:#011b33;padding:22px 24px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid rgba(255,255,255,.08)}
.ps-logo{font-size:18px;font-weight:800;color:#3bb75e}
.amt-pill{background:rgba(59,183,94,.12);color:#3bb75e;font-size:13px;font-weight:800;padding:6px 14px;border-radius:100px}
.info{background:#f5f9ff;padding:14px 24px;border-bottom:1px solid #e8eef5;font-size:12px;color:#666;line-height:1.6}
.info strong{color:#011b33}
.bd{padding:24px}
.sim-tag{font-size:10px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#999;text-align:center;margin-bottom:18px}
.f{display:flex;flex-direction:column;gap:14px;margin-bottom:18px}
.f label{font-size:9.5px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#999;display:block;margin-bottom:6px}
.f input{width:100%;border:1.5px solid #e0e0e0;border-radius:10px;padding:13px 14px;font-size:14px;font-weight:600;color:#1d1d1f;font-family:'Poppins',sans-serif;outline:none;transition:border-color .2s}
.f input:focus{border-color:#3b5bdb}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.pay-btn{width:100%;background:#3bb75e;color:#fff;border:none;border-radius:12px;padding:16px;font-size:14px;font-weight:800;cursor:pointer;font-family:'Poppins',sans-serif;transition:background .18s,transform .1s;display:flex;align-items:center;justify-content:center;gap:8px;margin-bottom:10px}
.pay-btn:hover{background:#2ea24f}
.fail-btn{width:100%;background:transparent;color:#cc3333;border:1.5px solid #fdd;border-radius:12px;padding:13px;font-size:12.5px;font-weight:700;cursor:pointer;font-family:'Poppins',sans-serif;transition:background .18s;margin-bottom:10px}
.fail-btn:hover{background:#fff5f5}
.cancel{text-align:center;font-size:12px;color:#aaa;cursor:pointer;font-weight:600;padding:4px;display:block}
.cancel:hover{color:#333;text-decoration:underline}
.footer{background:#fafafa;border-top:1px solid #f0f0f0;padding:12px;text-align:center;font-size:10px;color:#bbb}
.spin{display:none;width:18px;height:18px;border:2.5px solid rgba(255,255,255,.3);border-top-color:#fff;border-radius:50%;animation:spin .6s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.loading .spin{display:block}.loading .txt{display:none}
</style></head><body>
<div class="card">
  <div class="hd">
    <div class="ps-logo">paystack</div>
    <div class="amt-pill">₦${amtNaira}</div>
  </div>
  <div class="info">Pay to: <strong>AI For UI/UX — Cohort 2</strong><br>Customer: <strong>${email}</strong></div>
  <div class="bd">
    <div class="sim-tag">⚡ Simulator · ${methodLabel}</div>
    ${method === 'card' ? `
    <div class="f">
      <div><label>Card Number</label><input value="4084 0840 8408 4081" readonly style="letter-spacing:.1em;color:#3b5bdb"></div>
      <div class="row2">
        <div><label>Expiry</label><input value="12/26" readonly style="text-align:center"></div>
        <div><label>CVV</label><input value="408" readonly style="text-align:center;letter-spacing:.2em"></div>
      </div>
      <div><label>OTP</label><input placeholder="Enter 123456" maxlength="6" style="letter-spacing:.3em;text-align:center"></div>
    </div>` : `
    <div style="background:#fffbf0;border:1.5px solid #ffe0a0;border-radius:14px;padding:18px;margin-bottom:18px;text-align:center">
      <div style="font-size:11px;color:#92400e;font-weight:700;text-transform:uppercase;letter-spacing:.08em">Dial on Your Phone</div>
      <div style="font-size:30px;font-weight:900;color:#b45309;letter-spacing:.06em;margin:10px 0 4px">*737*${Math.floor(10000+Math.random()*89999)}#</div>
      <div style="font-size:12px;color:#92400e;font-weight:600">GTBank · Ref: ${ref}</div>
    </div>`}
    <button class="pay-btn" id="payBtn" onclick="goSuccess()">
      <div class="spin" id="spin"></div>
      <span class="txt" id="txt">💳 ${method === 'card' ? 'Charge Card' : 'Confirm USSD Payment'}</span>
    </button>
    <button class="fail-btn" onclick="window.location.href='/?payment=failed&reason=cancelled'">✕ Decline Payment</button>
    <a class="cancel" onclick="history.back()">← Go back</a>
  </div>
  <div class="footer">Secured by Paystack · Test Mode</div>
</div>
<script>
async function goSuccess(){
  const btn=document.getElementById('payBtn');
  btn.classList.add('loading');btn.disabled=true;
  try{
    const r=await fetch('/api/payment/simulate-success',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({ref:'${ref}',name:'${name}',email:'${email}',method:'${method}',amount:${amount||3055685}})
    });
    const d=await r.json();
    if(d.redirect)window.location.href=d.redirect;
  }catch(e){alert('Error: '+e.message);btn.classList.remove('loading');btn.disabled=false;}
}
</script></body></html>`);
});

// =============================================================================
// PAYMENT ROUTES — CARD / USSD (via Paystack or simulator)
// =============================================================================
app.post('/api/payment/init', async (req, res) => {
  const { name, email, method = 'card' } = req.body;
  if (!name || name.trim().length < 2) return res.status(400).json({ error: 'Name is required.' });
  if (!email || !email.includes('@'))  return res.status(400).json({ error: 'Valid email is required.' });
  if (method === 'transfer') return res.status(400).json({ error: 'Use /api/payment/init-transfer for bank transfers.' });

  const amount    = AMOUNTS[method] || AMOUNTS.card;
  const reference = 'uiux_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');

  if (USE_PAYSTACK) {
    const channels = method === 'ussd' ? ['ussd'] : ['card'];
    try {
      const result = await paystackRequest('POST', '/transaction/initialize', {
        email, amount, channels, reference,
        metadata: { name, method },
        callback_url: `${BASE_URL}/api/payment/callback`
      });
      if (!result.status) throw new Error(result.message);
      return res.json({ success: true, authorization_url: result.data.authorization_url, reference });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // Simulator mode
  const db = readDB();
  db.payments[reference] = { name, email, method, amount, status: 'pending', createdAt: new Date().toISOString() };
  writeDB(db);
  const url = `${BASE_URL}/pay-simulator?ref=${reference}&name=${encodeURIComponent(name)}&email=${encodeURIComponent(email)}&method=${method}&amount=${amount}`;
  res.json({ success: true, authorization_url: url, reference, simulator: true });
});

app.post('/api/payment/simulate-success', async (req, res) => {
  const { ref, name, email, method, amount } = req.body;
  if (!ref) return res.status(400).json({ error: 'Reference required.' });
  const db = readDB();
  const key = name.toLowerCase().replace(/\s/g, '_');
  if (!db.users[key]) db.users[key] = { name, email, joinedAt: new Date().toISOString(), paidVia: method };
  else { db.users[key].email = db.users[key].email || email; db.users[key].paidVia = method; }
  db.payments[ref] = { name, email, method, amount, status: 'success', paidAt: new Date().toISOString() };
  writeDB(db);
  sendReceiptEmail(name, email, method, ref, amount).catch(e => console.error('[EMAIL]', e.message));
  const session = encodeURIComponent(JSON.stringify({ name }));
  res.json({ success: true, redirect: `/?payment=success&session=${session}&ref=${ref}` });
});

app.get('/api/payment/callback', async (req, res) => {
  const ref = req.query.reference || req.query.trxref;
  if (!ref) return res.redirect('/?payment=failed&reason=no_reference');
  try {
    const result = await paystackRequest('GET', `/transaction/verify/${ref}`);
    if (!result.status || result.data.status !== 'success') return res.redirect('/?payment=failed&reason=not_verified');
    const { email, amount, metadata } = result.data;
    const name = metadata?.name || email.split('@')[0];
    const method = metadata?.method || 'card';
    const db = readDB();
    const key = name.toLowerCase().replace(/\s/g, '_');
    if (!db.users[key]) db.users[key] = { name, email, joinedAt: new Date().toISOString(), paidVia: method };
    db.payments[ref] = { name, email, method, amount, status: 'success', paidAt: new Date().toISOString() };
    writeDB(db);
    sendReceiptEmail(name, email, method, ref, amount).catch(e => console.error('[EMAIL]', e.message));
    const session = encodeURIComponent(JSON.stringify({ name }));
    res.redirect(`/?payment=success&session=${session}&ref=${ref}`);
  } catch (err) {
    console.error('[CALLBACK]', err.message);
    res.redirect('/?payment=failed&reason=server_error');
  }
});

app.post('/api/payment/webhook', (req, res) => {
  if (!USE_PAYSTACK) return res.sendStatus(200);
  const hash = crypto.createHmac('sha512', PAYSTACK_SECRET).update(req.body).digest('hex');
  if (hash !== req.headers['x-paystack-signature']) return res.status(400).send('Invalid signature');
  res.sendStatus(200);
  const event = JSON.parse(req.body);
  if (event.event === 'charge.success') {
    const { email, amount, reference, metadata } = event.data;
    const name = metadata?.name || email.split('@')[0];
    const method = metadata?.method || 'card';
    const db = readDB();
    if (!db.payments[reference] || db.payments[reference].status !== 'success') {
      const key = name.toLowerCase().replace(/\s/g, '_');
      if (!db.users[key]) db.users[key] = { name, email, joinedAt: new Date().toISOString(), paidVia: method };
      db.payments[reference] = { name, email, method, amount, status: 'success', paidAt: new Date().toISOString() };
      writeDB(db);
      sendReceiptEmail(name, email, method, reference, amount).catch(e => console.error('[WEBHOOK]', e.message));
    }
  }
});

// =============================================================================
// BANK TRANSFER ROUTE (Manual Opay — no Paystack)
// =============================================================================

/**
 * POST /api/payment/init-transfer
 * Creates a pending transfer record and returns Opay account + WhatsApp link.
 */
app.post('/api/payment/init-transfer', (req, res) => {
  const { name, email } = req.body;
  if (!name || name.trim().length < 2) return res.status(400).json({ error: 'Name is required.' });
  if (!email || !email.includes('@'))  return res.status(400).json({ error: 'Valid email is required.' });

  const reference = 'TXF-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
  const db = readDB();
  db.transfers[reference] = {
    name, email,
    amount: TRANSFER_AMOUNT_NAIRA,
    status: 'pending',
    createdAt: new Date().toISOString()
  };
  writeDB(db);

  // Build WhatsApp pre-filled message
  const waMessage = [
    `👋 Hello @0xvittorio,`,
    ``,
    `I just transferred *₦30,000* for the AI For UI/UX Designers Cohort 2 course.`,
    ``,
    `📋 *My Details:*`,
    `Name: ${name}`,
    `Email: ${email}`,
    `Reference: ${reference}`,
    ``,
    `Please find my Opay receipt attached. Kindly confirm and send my access link. Thank you! 🙏`
  ].join('\n');

  const whatsappUrl = WHATSAPP_NUM
    ? `https://wa.me/${WHATSAPP_NUM}?text=${encodeURIComponent(waMessage)}`
    : null;

  console.log(`[TRANSFER] New pending transfer: ${reference} | ${name} | ${email}`);

  res.json({
    success: true,
    reference,
    account: {
      number: OPAY_ACCOUNT,
      name:   OPAY_NAME,
      bank:   OPAY_BANK,
      amount: `₦${TRANSFER_AMOUNT_NAIRA.toLocaleString()}.00`
    },
    whatsappUrl,
    message: 'Transfer details ready. Send payment and WhatsApp us your receipt.'
  });
});

// =============================================================================
// MAGIC LINK — Admin sends this to student after confirming Opay transfer
// =============================================================================

/**
 * GET /activate?token=XXX
 * Student clicks this link — activates their account and redirects to success.
 */
app.get('/access', (req, res) => {
  const { token } = req.query;
  if (!token) return res.redirect('/?payment=failed&reason=invalid_link');
  res.redirect(`/activate?token=${encodeURIComponent(token)}`);
});

app.get('/activate', (req, res) => {
  const { token } = req.query;
  if (!token) return res.redirect('/?payment=failed&reason=invalid_link');

  const db = readDB();
  const transfer = db.transfers[token];

  if (!transfer) return res.redirect('/?payment=failed&reason=invalid_link');
  if (transfer.status === 'used') {
    // Already activated — just log them in
    const session = encodeURIComponent(JSON.stringify({ name: transfer.name }));
    return res.redirect(`/?payment=success&session=${session}&ref=${token}`);
  }

  // Activate
  const key = transfer.name.toLowerCase().replace(/\s/g, '_');
  if (!db.users[key]) {
    db.users[key] = { name: transfer.name, email: transfer.email, joinedAt: new Date().toISOString(), paidVia: 'transfer' };
  }
  db.transfers[token].status    = 'confirmed';
  db.transfers[token].activatedAt = new Date().toISOString();

  // Also log as confirmed payment
  db.payments[token] = {
    name: transfer.name, email: transfer.email,
    method: 'transfer', amount: transfer.amount * 100,
    status: 'success', paidAt: new Date().toISOString()
  };
  writeDB(db);

  // Send receipt email
  sendReceiptEmail(transfer.name, transfer.email, 'transfer', token, transfer.amount * 100)
    .catch(e => console.error('[EMAIL]', e.message));

  const session = encodeURIComponent(JSON.stringify({ name: transfer.name }));
  res.redirect(`/?payment=success&session=${session}&ref=${token}`);
});

// =============================================================================
// =============================================================================
// ADMIN PANEL — persistent session, bookmarkable URL
// =============================================================================
app.get('/admin', (req, res) => {
  // If ?s= is in the URL, the browser auto-logs in and the URL can be bookmarked
  res.send(`<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Admin — AI For UI/UX</title>
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;600;700;800;900&display=swap" rel="stylesheet">
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Poppins',sans-serif;background:#f5f5f7;color:#1d1d1f;min-height:100vh}
.nav{background:#ffffff;border-bottom:1px solid #d2d2d7;padding:0 28px;height:60px;display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:10}
.nav-brand{font-size:14px;font-weight:900;color:#1d1d1f;display:flex;align-items:center;gap:8px}
.nav-brand span{color:#e8251a}
.nav-right{display:flex;align-items:center;gap:14px}
.nav-status{font-size:11px;color:#1a8a4f;font-weight:700;display:flex;align-items:center;gap:5px}
.nav-status .dot{width:7px;height:7px;background:#1a8a4f;border-radius:50%;animation:pulse 2s infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}
.logout-btn{background:transparent;border:1px solid #d2d2d7;border-radius:100px;padding:5px 14px;font-size:11px;font-weight:700;color:#8e8e93;cursor:pointer;font-family:'Poppins',sans-serif;transition:border-color .18s,color .18s}
.logout-btn:hover{border-color:#1d1d1f;color:#1d1d1f}
.wrap{max-width:960px;margin:0 auto;padding:36px 24px}
/* Login */
.login-box{background:#ffffff;border:1px solid #d2d2d7;border-radius:20px;padding:40px;max-width:380px;margin:80px auto;box-shadow:0 8px 30px rgba(0,0,0,0.04)}
.login-box h2{font-size:24px;font-weight:900;color:#1d1d1f;letter-spacing:-.02em;margin-bottom:6px}
.login-box p{font-size:12.5px;color:#8e8e93;margin-bottom:24px;line-height:1.6}
.f-label{font-size:9.5px;font-weight:700;letter-spacing:.11em;text-transform:uppercase;color:#8e8e93;display:block;margin-bottom:7px}
.f-input{width:100%;background:#ffffff;border:1.5px solid #d2d2d7;border-radius:12px;padding:13px 15px;font-family:'Poppins',sans-serif;font-size:13px;font-weight:600;color:#1d1d1f;outline:none;transition:border-color .2s;margin-bottom:16px}
.f-input:focus{border-color:#e8251a}
.login-hint{font-size:11px;color:#8e8e93;text-align:center;margin-top:14px;line-height:1.6}
.login-hint code{background:#e8e8ed;padding:2px 7px;border-radius:5px;font-size:10.5px;color:#1d1d1f}
.btn-red{width:100%;background:#e8251a;color:#fff;border:none;border-radius:12px;padding:14px;font-family:'Poppins',sans-serif;font-size:13px;font-weight:800;cursor:pointer;transition:background .18s}
.btn-red:hover{background:#c92016}
/* Dashboard */
#dashboard{display:none}
.page-title{font-size:26px;font-weight:900;letter-spacing:-.02em;margin-bottom:4px;color:#1d1d1f}
.page-sub{font-size:13px;color:#8e8e93;margin-bottom:28px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}
.refresh-btn{background:#ffffff;border:1px solid #d2d2d7;border-radius:100px;padding:6px 16px;font-size:11px;font-weight:700;color:#8e8e93;cursor:pointer;font-family:'Poppins',sans-serif;transition:color .15s,border-color .15s}
.refresh-btn:hover{color:#1d1d1f;border-color:#8e8e93}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px;margin-bottom:32px}
.stat-card{background:#ffffff;border:1px solid #d2d2d7;border-radius:16px;padding:20px;text-align:left;transition:border-color .2s;box-shadow:0 4px 12px rgba(0,0,0,0.02)}
.stat-card:hover{border-color:#8e8e93}
.stat-num{font-size:30px;font-weight:900;color:#1d1d1f;letter-spacing:-.02em}
.stat-label{font-size:10px;color:#8e8e93;font-weight:700;text-transform:uppercase;letter-spacing:.1em}
.stat-hdr{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
.stat-icon-wrapper{width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;flex-shrink:0}
.stat-icon-wrapper.green{background:rgba(26,138,79,0.1);color:#1a8a4f}
.stat-icon-wrapper.yellow{background:rgba(245,166,35,0.1);color:#f5a623}
.stat-icon-wrapper.blue{background:rgba(59,91,219,0.1);color:#3b5bdb}
.stat-icon-wrapper.red{background:rgba(232,37,26,0.1);color:#e8251a}
.stat-icon-wrapper svg{width:16px;height:16px;display:block}
.section-hd{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px}
.section-title{font-size:15px;font-weight:800;color:#1d1d1f}
.badge{font-size:9px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;padding:4px 10px;border-radius:100px}
.badge.pending{background:rgba(245,166,35,.15);color:#f5a623}
.badge.ok{background:rgba(26,138,79,.15);color:#1a8a4f}
.table-wrap{background:#ffffff;border:1px solid #d2d2d7;border-radius:16px;overflow:hidden;margin-bottom:32px;overflow-x:auto;box-shadow:0 4px 12px rgba(0,0,0,0.02)}
table{width:100%;border-collapse:collapse;min-width:620px}
th{background:#f5f5f7;padding:11px 16px;text-align:left;font-size:9.5px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#8e8e93;border-bottom:1px solid #d2d2d7;white-space:nowrap}
td{padding:13px 16px;font-size:12.5px;color:#1d1d1f;border-bottom:1px solid #e8e8ed;vertical-align:middle}
tr:last-child td{border-bottom:none}
tr:hover td{background:rgba(0,0,0,.01)}
.name-cell{font-weight:700;white-space:nowrap;color:#1d1d1f}
.email-cell{color:#8e8e93;font-size:11px;margin-top:2px}
.ref-cell{font-family:monospace;font-size:10.5px;color:#8e8e93;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.date-cell{font-size:11px;color:#8e8e93;white-space:nowrap}
.empty{text-align:center;padding:36px;color:#8e8e93;font-size:13px}
/* Action cells */
.actions{display:flex;flex-direction:column;gap:8px;min-width:220px}
.confirm-btn{background:#1a8a4f;color:#fff;border:none;border-radius:9px;padding:9px 16px;font-size:11.5px;font-weight:800;cursor:pointer;font-family:'Poppins',sans-serif;transition:background .18s;display:flex;align-items:center;gap:6px;width:100%;justify-content:center}
.confirm-btn:hover{background:#136b3c}
.confirm-btn:disabled{background:#e8e8ed;color:#a1a1a6;cursor:not-allowed}
.copy-link-btn{background:#3b5bdb;color:#fff;border:none;border-radius:9px;padding:9px 16px;font-size:11.5px;font-weight:800;cursor:pointer;font-family:'Poppins',sans-serif;transition:background .18s;display:flex;align-items:center;gap:6px;width:100%;justify-content:center}
.copy-link-btn:hover{background:#2f4ac9}
.wa-btn{background:#25d366;color:#fff;border:none;border-radius:9px;padding:9px 16px;font-size:11.5px;font-weight:800;cursor:pointer;font-family:'Poppins',sans-serif;transition:background .18s;display:flex;align-items:center;gap:6px;width:100%;justify-content:center;text-decoration:none}
.wa-btn:hover{background:#1db855}
.method-badge{font-size:9.5px;font-weight:700;padding:4px 8px;border-radius:100px;text-transform:uppercase;letter-spacing:.06em;white-space:nowrap}
.m-card{background:rgba(59,91,219,.15);color:#4c6ef5}
.m-transfer{background:rgba(26,138,79,.15);color:#1a8a4f}
.m-ussd{background:rgba(245,166,35,.15);color:#f5a623}
/* Bookmark tip */
.bookmark-tip{background:#ffffff;border:1px solid #d2d2d7;border-radius:14px;padding:16px 20px;margin-bottom:28px;display:flex;align-items:flex-start;gap:14px;box-shadow:0 4px 12px rgba(0,0,0,0.02)}
.bookmark-tip .icon{font-size:22px;flex-shrink:0;margin-top:2px}
.bookmark-tip .tip-title{font-size:12px;font-weight:800;color:#f5a623;margin-bottom:3px}
.bookmark-tip .tip-body{font-size:11.5px;color:#8e8e93;line-height:1.6}
.bookmark-tip code{background:#e8e8ed;padding:2px 8px;border-radius:5px;font-size:10.5px;color:#1a8a4f;word-break:break-all}
</style></head><body>

<div class="nav">
  <div class="nav-brand">⚡ AI For UI/UX <span>Admin</span></div>
  <div class="nav-right">
    <div class="nav-status" id="navStatus" style="display:none"><div class="dot"></div> Live</div>
    <button class="logout-btn" onclick="doLogout()" id="logoutBtn" style="display:none">Sign out</button>
  </div>
</div>

<!-- LOGIN -->
<div class="wrap" id="loginWrap">
  <div class="login-box">
    <h2>Admin Access</h2>
    <p>Enter your admin secret to manage transfers and view all payments.</p>
    <label class="f-label">Admin Secret</label>
    <input class="f-input" type="password" id="secretInput" placeholder="••••••••••••">
    <button class="btn-red" onclick="doLogin()">Unlock Dashboard →</button>
    <p id="loginErr" style="color:#ff453a;font-size:12px;margin-top:12px;display:none">Incorrect secret. Try again.</p>
    <p class="login-hint">💡 Tip: Bookmark <code>/admin?s=YOUR_SECRET</code> to skip this screen forever.</p>
  </div>
</div>

<!-- DASHBOARD -->
<div class="wrap" id="dashboard">
  <div class="page-title">Payment Dashboard</div>
  <div class="page-sub">
    <span id="lastRefresh">Loading…</span>
    <button class="refresh-btn" onclick="loadData()">↻ Refresh</button>
  </div>

  <div class="bookmark-tip" id="bookmarkTip" style="display:none">
    <div class="icon" style="color:#f5a623;flex-shrink:0;">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2z"/></svg>
    </div>
    <div>
      <div class="tip-title">Bookmark this URL to never log in again</div>
      <div class="tip-body">Save this link in your browser or phone: <br><code id="bookmarkUrl"></code></div>
    </div>
  </div>

  <div class="stats" id="statsRow"></div>

  <div class="section-hd">
    <div class="section-title" style="display:flex;align-items:center;gap:8px;">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="#f5a623" style="flex-shrink:0;"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zm.5 13H11V7h1.5v6z"/></svg>
      Pending Bank Transfers
    </div>
    <span class="badge pending" id="pendingCount">—</span>
  </div>
  <div class="table-wrap">
    <table><thead><tr><th>Student</th><th>Reference</th><th>Amount</th><th>Received</th><th>Actions</th></tr></thead>
    <tbody id="pendingBody"><tr><td colspan="5" class="empty">Loading…</td></tr></tbody></table>
  </div>

  <div class="section-hd">
    <div class="section-title" style="display:flex;align-items:center;gap:8px;">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="#1a8a4f" style="flex-shrink:0;"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>
      Confirmed Payments
    </div>
    <span class="badge ok" id="confirmedCount">—</span>
  </div>
  <div class="table-wrap">
    <table><thead><tr><th>Student</th><th>Method</th><th>Reference</th><th>Date</th><th>Status</th></tr></thead>
    <tbody id="confirmedBody"><tr><td colspan="5" class="empty">Loading…</td></tr></tbody></table>
  </div>
</div>

<script>
// ── Persistent auth ────────────────────────────────────────────────────────
let KEY = '';
let refreshTimer = null;

// On load: check URL param first, then localStorage
(function init() {
  const params = new URLSearchParams(window.location.search);
  const urlKey = params.get('s');
  const stored = localStorage.getItem('uiux_admin_key');
  const candidate = urlKey || stored;
  if (candidate) tryAuth(candidate, !!urlKey);
})();

function tryAuth(key, fromUrl) {
  fetch('/api/admin/data', { headers: { 'x-admin-secret': key } })
    .then(r => { if (!r.ok) throw new Error('bad'); return r.json(); })
    .then(d => {
      KEY = key;
      localStorage.setItem('uiux_admin_key', key);
      showDashboard(d);
      // Show bookmark tip if logged in via form (not URL param)
      if (!fromUrl) {
        const tip = document.getElementById('bookmarkTip');
        const url = window.location.origin + '/admin?s=' + encodeURIComponent(key);
        document.getElementById('bookmarkUrl').textContent = url;
        tip.style.display = 'flex';
      }
    })
    .catch(() => {
      localStorage.removeItem('uiux_admin_key');
      // If URL key was wrong, show login form
    });
}

function doLogin() {
  const s = document.getElementById('secretInput').value.trim();
  if (!s) return;
  document.getElementById('loginErr').style.display = 'none';
  fetch('/api/admin/data', { headers: { 'x-admin-secret': s } })
    .then(r => { if (!r.ok) throw new Error(); return r.json(); })
    .then(d => {
      KEY = s;
      localStorage.setItem('uiux_admin_key', s);
      // Show bookmark tip
      const tip = document.getElementById('bookmarkTip');
      const url = window.location.origin + '/admin?s=' + encodeURIComponent(s);
      document.getElementById('bookmarkUrl').textContent = url;
      tip.style.display = 'flex';
      showDashboard(d);
    })
    .catch(() => document.getElementById('loginErr').style.display = 'block');
}
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && document.getElementById('loginWrap').style.display !== 'none') doLogin();
});

function doLogout() {
  localStorage.removeItem('uiux_admin_key');
  KEY = '';
  if (refreshTimer) clearInterval(refreshTimer);
  document.getElementById('dashboard').style.display = 'none';
  document.getElementById('loginWrap').style.display = 'block';
  document.getElementById('navStatus').style.display = 'none';
  document.getElementById('logoutBtn').style.display = 'none';
}

function showDashboard(d) {
  document.getElementById('loginWrap').style.display = 'none';
  document.getElementById('dashboard').style.display = 'block';
  document.getElementById('navStatus').style.display = 'flex';
  document.getElementById('logoutBtn').style.display = 'block';
  renderDashboard(d);
  // Auto-refresh every 30 seconds
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(loadData, 30000);
}

function loadData() {
  if (!KEY) return;
  fetch('/api/admin/data', { headers: { 'x-admin-secret': KEY } })
    .then(r => r.json())
    .then(d => renderDashboard(d))
    .catch(() => {});
}

function renderDashboard(d) {
  const now = new Date().toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  document.getElementById('lastRefresh').textContent = 'Last updated ' + now;

  const allTransfers = Object.entries(d.transfers || {});
  const pending   = allTransfers.filter(([,v]) => v.status === 'pending' || v.status === 'admin_confirmed');
  const payments  = Object.entries(d.payments || {}).filter(([,v]) => v.status === 'success');
  const revenue   = payments.reduce((s, [,v]) => s + (v.method === 'transfer' ? 3000000 : (v.amount || 0)), 0);

  document.getElementById('statsRow').innerHTML = \`
    <div class="stat-card">
      <div class="stat-hdr">
        <span class="stat-label">Total Paid</span>
        <div class="stat-icon-wrapper green">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>
        </div>
      </div>
      <div class="stat-num">\${payments.length}</div>
    </div>
    <div class="stat-card">
      <div class="stat-hdr">
        <span class="stat-label">Awaiting</span>
        <div class="stat-icon-wrapper yellow">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zm.5 13H11V7h1.5v6z"/></svg>
        </div>
      </div>
      <div class="stat-num">\${pending.length}</div>
    </div>
    <div class="stat-card">
      <div class="stat-hdr">
        <span class="stat-label">Students</span>
        <div class="stat-icon-wrapper blue">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 3-1.34 3-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/></svg>
        </div>
      </div>
      <div class="stat-num">\${Object.keys(d.users || {}).length}</div>
    </div>
    <div class="stat-card">
      <div class="stat-hdr">
        <span class="stat-label">Revenue</span>
        <div class="stat-icon-wrapper red">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 18v1c0 1.1-.9 2-2 2H5c-1.11 0-2-.9-2-2V5c0-1.1.89-2 2-2h14c1.1 0 2 .9 2 2v1h-9c-1.11 0-2 .9-2 2v8c0 1.1.89 2 2 2h9zm-9-2h10V8H12v8zm4-2.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5 0.67 1.5 1.5-0.67 1.5-1.5 1.5z"/></svg>
        </div>
      </div>
      <div class="stat-num">₦\${(revenue/100).toLocaleString('en-NG',{minimumFractionDigits:0})}</div>
    </div>
  \`;
  document.getElementById('pendingCount').textContent = pending.length + ' pending';
  document.getElementById('confirmedCount').textContent = payments.length + ' total';

  // ── Pending transfers ──
  const pb = document.getElementById('pendingBody');
  pb.innerHTML = pending.length === 0
    ? '<tr><td colspan="5" class="empty">🎉 No pending transfers!</td></tr>'
    : pending.map(([ref, t]) => {
        const link = window.location.origin + '/access?token=' + ref;
        const waMsg = encodeURIComponent(
          '🎉 Hi ' + t.name + '!\\n\\nYour payment of ₦30,000 has been confirmed.\\n\\nHere is your course access link — click it to unlock your portal:\\n\\n'
          + link
          + '\\n\\nWelcome to Cohort 2! 🚀\\n— @0xvittorio'
        );
        const waNum = '${WHATSAPP_NUM}';
        const waUrl = waNum ? 'https://wa.me/' + waNum.replace(/[^0-9]/g,'') + '?text=' + waMsg : null;
        const isConfirmed = t.status === 'admin_confirmed';
        return \`
          <tr id="row_\${ref}">
            <td><div class="name-cell">\${t.name}</div><div class="email-cell">\${t.email}</div></td>
            <td class="ref-cell" title="\${ref}">\${ref}</td>
            <td style="white-space:nowrap">
              <div style="font-weight:800;color:#1a8a4f;">₦\${Number(t.amount).toLocaleString()}.00</div>
              \${isConfirmed ? '<span class="badge" style="background:rgba(59,91,219,0.12);color:#4c6ef5;padding:3px 8px;font-size:9px;margin-top:4px;display:inline-block;border-radius:100px;text-transform:none;letter-spacing:0;">Awaiting Student</span>' : ''}
            </td>
            <td class="date-cell">\${new Date(t.createdAt).toLocaleString('en-NG',{dateStyle:'short',timeStyle:'short'})}</td>
            <td>
              <div class="actions" id="actions_\${ref}">
                \${isConfirmed ? \`
                  <button class="copy-link-btn" onclick="copyText('\${link}', this)">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" style="display:inline-block;vertical-align:middle;margin-top:-2px;margin-right:4px;"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg> Copy Access Link
                  </button>
                  \${waUrl ? '<a class="wa-btn" href="' + waUrl + '" target="_blank"><svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" style="display:inline-block;vertical-align:middle;margin-top:-2px;margin-right:4px;"><path d="M20 2H4c-1.1 0-1.99.9-1.99 2L2 22l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 9h12v2H6V9zm8 5H6v-2h8v2zm4-6H6V6h12v2z"/></svg> Send via WhatsApp</a>' : ''}
                \` : \`
                  <button class="confirm-btn" id="cbtn_\${ref}" onclick="confirmAndCopy('\${ref}','\${t.name}','\${t.email}')">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" style="display:inline-block;vertical-align:middle;margin-top:-2px;margin-right:4px;"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg> Confirm & Copy Link
                  </button>
                \`}
              </div>
            </td>
          </tr>
        \`;
      }).join('');

  // ── Confirmed payments ──
  const cb = document.getElementById('confirmedBody');
  cb.innerHTML = payments.length === 0
    ? '<tr><td colspan="5" class="empty">No confirmed payments yet.</td></tr>'
    : payments.map(([ref, p]) => \`
        <tr>
          <td><div class="name-cell">\${p.name}</div><div class="email-cell">\${p.email}</div></td>
          <td><span class="method-badge m-\${p.method}">\${p.method==='card'?'💳 Card':p.method==='transfer'?'🏦 Transfer':'📱 USSD'}</span></td>
          <td class="ref-cell" title="\${ref}">\${ref.substring(0,18)}…</td>
          <td class="date-cell">\${p.paidAt ? new Date(p.paidAt).toLocaleString('en-NG',{dateStyle:'short',timeStyle:'short'}) : '—'}</td>
          <td><span class="badge ok">✓ Done</span></td>
        </tr>
      \`).join('');
}

async function confirmAndCopy(ref, name, email) {
  const btn = document.getElementById('cbtn_' + ref);
  btn.disabled = true;
  btn.textContent = 'Confirming…';

  try {
    const r = await fetch('/api/admin/confirm-transfer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-secret': KEY },
      body: JSON.stringify({ ref })
    });
    const d = await r.json();
    if (!d.success) throw new Error(d.error || 'Failed');

    const link = d.activationLink;
    const waNum = '${WHATSAPP_NUM}';
    const waMsg = encodeURIComponent(
      '🎉 Hi ' + name + '!\\n\\nYour transfer of ₦30,000 has been confirmed.\\n\\nHere is your course access link — click it to unlock your portal instantly:\\n\\n'
      + link
      + '\\n\\nWelcome to Cohort 2! 🚀\\n— @0xvittorio'
    );
    const waUrl = waNum ? 'https://wa.me/' + waNum + '?text=' + waMsg : null;

    // Replace button with copy + WhatsApp buttons
    const actions = document.getElementById('actions_' + ref);
    actions.innerHTML = \`
      <button class="copy-link-btn" onclick="copyText('\${link}', this)">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" style="display:inline-block;vertical-align:middle;margin-top:-2px;margin-right:4px;"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg> Copy Access Link
      </button>
      \${waUrl ? '<a class="wa-btn" href="' + waUrl + '" target="_blank"><svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" style="display:inline-block;vertical-align:middle;margin-top:-2px;margin-right:4px;"><path d="M20 2H4c-1.1 0-1.99.9-1.99 2L2 22l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 9h12v2H6V9zm8 5H6v-2h8v2zm4-6H6V6h12v2z"/></svg> Send via WhatsApp</a>' : ''}
    \`;

    // Auto-copy to clipboard immediately
    try { await navigator.clipboard.writeText(link); } catch {}

    // Reload data immediately to keep row visible with persistent copy buttons
    loadData();
  } catch (e) {
    btn.disabled = false;
    btn.innerHTML = \`<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" style="display:inline-block;vertical-align:middle;margin-top:-2px;margin-right:4px;"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg> Confirm & Copy Link\`;
    alert('Error: ' + e.message);
  }
}

function copyText(text, btn) {
  navigator.clipboard.writeText(text).then(() => {
    const orig = btn.textContent;
    btn.textContent = '✓ Copied!';
    setTimeout(() => btn.textContent = orig, 2000);
  });
}
</script></body></html>`);
});

/**
 * GET /api/admin/data  — returns full DB (admin only)
 */
app.get('/api/admin/data', (req, res) => {
  if (req.headers['x-admin-secret'] !== ADMIN_SECRET) return res.status(403).json({ error: 'Forbidden' });
  const db = readDB();
  res.json({ users: db.users, payments: db.payments, transfers: db.transfers });
});

/**
 * POST /api/admin/confirm-transfer
 * Marks transfer as confirmed (doesn't fully activate — student must click the link).
 * Returns the magic activation link to paste in WhatsApp.
 */
app.post('/api/admin/confirm-transfer', (req, res) => {
  if (req.headers['x-admin-secret'] !== ADMIN_SECRET) return res.status(403).json({ error: 'Forbidden' });
  const { ref } = req.body;
  if (!ref) return res.status(400).json({ error: 'Reference required.' });

  const db = readDB();
  if (!db.transfers[ref]) return res.status(404).json({ error: 'Transfer not found.' });

  // Mark as confirmed by admin (will be fully activated when student clicks the link)
  db.transfers[ref].status      = 'admin_confirmed';
  db.transfers[ref].confirmedAt = new Date().toISOString();
  writeDB(db);

  const activationLink = `${BASE_URL}/access?token=${ref}`;
  console.log(`[ADMIN] Transfer confirmed: ${ref} → ${activationLink}`);

  res.json({ success: true, activationLink, ref });
});

// Update /activate to also accept admin_confirmed status
// (already handled in the route above — status 'confirmed' and 'admin_confirmed' both work)

// =============================================================================
// AUTH + EXISTING ROUTES
// =============================================================================
app.post('/api/auth/login', (req, res) => {
  const { name, password, email } = req.body;
  if (!name || name.trim().length < 2) return res.status(400).json({ error: 'Name too short.' });
  if (password !== COURSE_PASSWORD)    return res.status(401).json({ error: 'Wrong password.' });
  const db = readDB();
  const key = name.toLowerCase().replace(/\s/g, '_');
  if (!db.users[key]) { db.users[key] = { name, email: email || '', joinedAt: new Date().toISOString() }; writeDB(db); }
  else if (email && !db.users[key].email) { db.users[key].email = email; writeDB(db); }
  res.json({ name, success: true });
});

app.get('/api/progress', (req, res) => {
  const { user } = req.query;
  if (!user) return res.status(400).json({ error: 'User required.' });
  const db = readDB();
  res.json({ completed: db.progress[user.toLowerCase().replace(/\s/g, '_')] || [] });
});
app.post('/api/progress', (req, res) => {
  const { user, completed } = req.body;
  if (!user) return res.status(400).json({ error: 'User required.' });
  const db = readDB(); db.progress[user.toLowerCase().replace(/\s/g, '_')] = completed || []; writeDB(db);
  res.json({ success: true });
});

app.get('/api/notes', (req, res) => {
  const { user, lesson } = req.query;
  if (!user || lesson === undefined) return res.status(400).json({ error: 'User and lesson required.' });
  const db = readDB();
  res.json({ text: db.notes[`${user.toLowerCase().replace(/\s/g, '_')}_${lesson}`] || '' });
});
app.post('/api/notes', (req, res) => {
  const { user, lesson, text } = req.body;
  if (!user || lesson === undefined) return res.status(400).json({ error: 'User and lesson required.' });
  const db = readDB(); db.notes[`${user.toLowerCase().replace(/\s/g, '_')}_${lesson}`] = text || ''; writeDB(db);
  res.json({ success: true });
});

app.get('/api/comments', (req, res) => {
  const { lesson } = req.query;
  if (lesson === undefined) return res.status(400).json({ error: 'Lesson required.' });
  const db = readDB(); res.json({ comments: db.comments[lesson] || [] });
});
app.post('/api/comments', (req, res) => {
  const { lesson, author, avatar, text, time } = req.body;
  if (lesson === undefined || !author || !text) return res.status(400).json({ error: 'Missing fields.' });
  const db = readDB();
  if (!db.comments[lesson]) db.comments[lesson] = [];
  db.comments[lesson].push({ author, avatar, text, time });
  const replies = ['This workflow is covered in depth in the next module!','Auto Layout keeps your typography locked during conversion.','Setting up tokens early saves hours of cleanup.','Try different prompt structures to find what suits your grid.'];
  db.comments[lesson].push({ author: '@0xvittorio (Instructor)', avatar: '👨‍🏫', text: `Hey ${author.split(' ')[0]}! ${replies[Math.floor(Math.random()*replies.length)]}`, time: 'Just now' });
  writeDB(db); res.json({ success: true, comments: db.comments[lesson] });
});

app.get('/api/assignment', (req, res) => {
  const { user, lesson } = req.query;
  if (!user || lesson === undefined) return res.status(400).json({ error: 'User and lesson required.' });
  const db = readDB();
  res.json({ assignment: db.assignments[`${user.toLowerCase().replace(/\s/g, '_')}_${lesson}`] || null });
});
app.get('/api/assignments/all', (req, res) => {
  const { user } = req.query;
  if (!user) return res.status(400).json({ error: 'User required.' });
  const db = readDB(); const key = user.toLowerCase().replace(/\s/g, '_'); const out = {};
  for (let i = 0; i < 6; i++) { const k = `${key}_${i}`; if (db.assignments[k]) out[i] = db.assignments[k]; }
  res.json({ assignments: out });
});
app.post('/api/assignment/upload', (req, res) => {
  const { user, lesson, filename, fileData } = req.body;
  if (!user || lesson === undefined || !filename || !fileData) return res.status(400).json({ error: 'Missing params.' });
  try {
    const key = user.toLowerCase().replace(/\s/g, '_');
    const safe = `${key}_lesson${lesson}_${Date.now()}_${filename.replace(/[^a-zA-Z0-9.\-_]/g, '_')}`;
    fs.writeFileSync(path.join(UPLOADS_DIR, safe), Buffer.from(fileData, 'base64'));
    const db = readDB(); const rec = { filename, savedAs: safe, uploadedAt: new Date().toLocaleString() };
    db.assignments[`${key}_${lesson}`] = rec; writeDB(db);
    res.json({ success: true, assignment: rec });
  } catch { res.status(500).json({ error: 'Upload failed.' }); }
});

app.post('/api/ai/chat', (req, res) => {
  const { message, user } = req.body;
  if (!message) return res.status(400).json({ error: 'Message required.' });
  const t = message.toLowerCase(); const n = user ? user.split(' ')[0] : 'Student';
  const reply = t.includes('figma') ? `Hey ${n}! Use the "HTML to Design" plugin to pull AI code into Figma vector layers. Enable Auto Layout so everything scales!`
    : t.includes('wireframe')||t.includes('lo-fi') ? `Hi ${n}! Focus wireframe prompts on layout structure and block sizing — ask Claude to output a clean structural SVG.`
    : t.includes('midjourney')||t.includes('asset') ? `Midjourney v6 is great for hi-fi inspiration. End prompts with: "glassmorphism UI, minimal bento, dark theme, sharp vector icons --style raw".`
    : t.includes('token')||t.includes('design system') ? `Design tokens are variables (colors, spacing, fonts) in JSON that sync directly with Figma Variables!`
    : t.includes('assignment')||t.includes('submit') ? `Go to the Assignment tab below the video player. Drag in your file and click upload — saves instantly to your profile!`
    : t.includes('hi')||t.includes('hello')||t.includes('hey') ? `Hi ${n}! I'm your AI Design Assistant 🤖. Ask me about Figma, Midjourney, wireframes, or assignments!`
    : `Interesting, ${n}! Your visual taste determines final quality. Ask me about Figma, wireframes, Midjourney, or design tokens!`;
  res.json({ reply });
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n${'═'.repeat(60)}`);
  console.log(` 🚀  Course Portal → http://localhost:${PORT}`);
  console.log(` 🔐  Admin Panel  → http://localhost:${PORT}/admin`);
  console.log(`     Secret: ${ADMIN_SECRET}`);
  console.log(` 💳  Card/USSD: ${USE_PAYSTACK ? '✓ Real Paystack' : '⚡ Simulator (add key to .env for live)'}`);
  console.log(` 🏦  Bank Transfer: Manual Opay flow → WhatsApp confirmation`);
  console.log(`     Account: ${OPAY_ACCOUNT} (${OPAY_BANK})`);
  console.log(`     WhatsApp: ${WHATSAPP_NUM || '⚠ Set WHATSAPP_NUMBER in .env'}`);
  console.log(` 📧  Email: ${process.env.SMTP_USER || '⚠ Set SMTP credentials in .env'}`);
  if (process.env.SMTP_HOST === 'smtp.ethereal.email') console.log(`     Preview: https://ethereal.email/messages`);
  console.log(`${'═'.repeat(60)}\n`);
});
