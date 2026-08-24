const CONFIG = {
  SPREADSHEET_ID: '1YdMLqH-OU5HtDfIo1O9Nn9aZjnWcxI3wUvdpXxcguf0',
  SHEET_NAME: 'Receipts',
  DRIVE_FOLDER_NAME: 'Receipt Tracker Uploads',
  GEMINI_KEY_PROPERTY: 'GEMINI_API_KEY',
  CARD_OPTIONS_PROPERTY: 'CARD_OPTIONS',
  CATEGORY_OPTIONS_PROPERTY: 'CATEGORY_OPTIONS',
  LOGIN_USERS_PROPERTY: 'LOGIN_USERS_JSON',
  AUTH_SECRET_PROPERTY: 'AUTH_SECRET',
  SESSION_HOURS: 12
};

// ONE-TIME LOGIN SETUP:
// 1) Temporarily enter the two usernames/passwords below.
// 2) Run setupLoginUsers_() from the Apps Script editor.
// 3) Replace the passwords below with CHANGE_ME again and save the file.
const TEMP_LOGIN_SETUP = [
  { username: 'person1', password: 'CHANGE_ME', displayName: 'Person 1' },
  { username: 'person2', password: 'CHANGE_ME', displayName: 'Person 2' }
];

function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Receipt Tracker')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no');
}

function login(username, password) {
  username = String(username || '').trim().toLowerCase();
  password = String(password || '');
  if (!username || !password) throw new Error('Enter your username and password.');

  const users = getLoginUsers_();
  const user = users.find(u => u.username === username);
  if (!user || !constantTimeEquals_(hashPassword_(password, user.salt), user.passwordHash)) {
    Utilities.sleep(350);
    throw new Error('Incorrect username or password.');
  }

  const token = createSessionToken_(user);
  return { token: token, bootstrap: getBootstrapDataForUser_(user) };
}

function restoreSession(token) {
  const user = requireSession_(token);
  return getBootstrapDataForUser_(user);
}

function logout(token) {
  // Sessions are signed/stateless. The browser deletes its token on logout.
  // This function still validates the token so the UI can cleanly finish logout.
  requireSession_(token);
  return { ok: true };
}

function getBootstrapData(token) {
  const user = requireSession_(token);
  return getBootstrapDataForUser_(user);
}

function getBootstrapDataForUser_(user) {
  const props = PropertiesService.getScriptProperties();
  return {
    username: user.username,
    displayName: user.displayName || user.username,
    categories: csvOrDefault_(props.getProperty(CONFIG.CATEGORY_OPTIONS_PROPERTY), [
      'Groceries','Dining','Gas','Household','Clothing','Medical','Auto','Travel','Entertainment','Kids','Utilities','Business','Other'
    ]),
    cards: csvOrDefault_(props.getProperty(CONFIG.CARD_OPTIONS_PROPERTY), [
      'Amex •1234','Chase Visa •5678','Debit •9012'
    ])
  };
}

function analyzeReceipt(token, dataUrl) {
  const user = requireSession_(token);
  if (!dataUrl || !dataUrl.startsWith('data:image/')) throw new Error('Please upload a receipt image.');

  const apiKey = PropertiesService.getScriptProperties().getProperty(CONFIG.GEMINI_KEY_PROPERTY);
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured in Script Properties.');

  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) throw new Error('Unsupported image format.');

  const mimeType = match[1];
  const base64 = match[2];
  const categories = getBootstrapDataForUser_(user).categories;

  const prompt = `You are extracting fields from a retail receipt image. Return ONLY valid JSON with this exact shape:\n{
    "date": "YYYY-MM-DD or empty string",
    "store": "merchant/store name",
    "total": number or null,
    "last4": "last 4 digits if clearly printed, otherwise empty string",
    "category": "one of: ${categories.join(', ')}",
    "items": "comma-delimited list of purchased item names, or empty string if unreadable",
    "notes": "short note only if something is uncertain"
  }\nRules: Use the final amount actually paid as total. Do not guess card digits. Pick the best matching category. For items, include purchased products only; exclude subtotal, tax, discounts, payment lines, change, loyalty text, and receipt metadata. Keep useful size/variant words when visible. Return items as a single comma-delimited string with no bullets.`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const payload = {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: base64 } }] }],
    generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
  };

  const response = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true
  });

  const status = response.getResponseCode();
  const body = response.getContentText();
  if (status < 200 || status >= 300) throw new Error(`Gemini request failed (${status}): ${body}`);

  const parsed = JSON.parse(body);
  const text = parsed?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('No receipt data was returned.');

  let result;
  try { result = JSON.parse(text); }
  catch (e) { result = JSON.parse(text.replace(/^```json\s*/i, '').replace(/```$/,'').trim()); }

  return {
    date: result.date || '', store: result.store || '',
    total: typeof result.total === 'number' ? result.total : '',
    last4: result.last4 || '',
    category: categories.includes(result.category) ? result.category : 'Other',
    items: normalizeItems_(result.items), notes: result.notes || ''
  };
}

function saveReceipt(token, form) {
  const user = requireSession_(token);
  validateReceipt_(form);

  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  const sheet = getOrCreateSheet_(ss);
  const folder = getOrCreateFolder_();
  const imageUrl = saveImage_(folder, form.imageDataUrl, form.store, form.date);
  const person = user.displayName || user.username;

  sheet.appendRow([
    new Date(form.date + 'T12:00:00'), form.store.trim(), Number(form.total), form.category,
    form.card, form.last4 || '', person, normalizeItems_(form.items), form.notes || '',
    imageUrl, new Date(), user.username
  ]);

  return { ok: true, message: 'Receipt saved.' };
}

function setupReceiptSheet_() {
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  const sheet = getOrCreateSheet_(ss);
  return { sheetName: sheet.getName(), spreadsheetUrl: ss.getUrl() };
}

function setupLoginUsers_() {
  if (!Array.isArray(TEMP_LOGIN_SETUP) || TEMP_LOGIN_SETUP.length < 1) throw new Error('Add at least one login user first.');
  if (TEMP_LOGIN_SETUP.some(u => !u.username || !u.password || u.password === 'CHANGE_ME')) {
    throw new Error('Edit TEMP_LOGIN_SETUP with real usernames/passwords before running setupLoginUsers_().');
  }

  const props = PropertiesService.getScriptProperties();
  ensureAuthSecret_();
  const usernames = new Set();
  const users = TEMP_LOGIN_SETUP.map(u => {
    const username = String(u.username).trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new Error(`Invalid username: ${username}`);
    if (usernames.has(username)) throw new Error(`Duplicate username: ${username}`);
    usernames.add(username);
    const password = String(u.password);
    if (password.length < 8) throw new Error(`Password for ${username} must be at least 8 characters.`);
    const salt = Utilities.getUuid().replace(/-/g, '');
    return {
      username: username,
      displayName: String(u.displayName || username).trim(),
      salt: salt,
      passwordHash: hashPassword_(password, salt)
    };
  });
  props.setProperty(CONFIG.LOGIN_USERS_PROPERTY, JSON.stringify(users));
  return { ok: true, users: users.map(u => u.username), message: 'Login users saved. Now remove the plaintext passwords from TEMP_LOGIN_SETUP.' };
}

function getLoginUsers_() {
  const raw = PropertiesService.getScriptProperties().getProperty(CONFIG.LOGIN_USERS_PROPERTY);
  if (!raw) throw new Error('Login has not been configured. Run setupLoginUsers_() from the Apps Script editor.');
  try { return JSON.parse(raw); }
  catch (e) { throw new Error('LOGIN_USERS_JSON is invalid. Run setupLoginUsers_() again.'); }
}

function hashPassword_(password, salt) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, `${salt}:${password}`, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/,'');
}

function ensureAuthSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty(CONFIG.AUTH_SECRET_PROPERTY);
  if (!secret) {
    secret = Utilities.getUuid().replace(/-/g,'') + Utilities.getUuid().replace(/-/g,'');
    props.setProperty(CONFIG.AUTH_SECRET_PROPERTY, secret);
  }
  return secret;
}

function createSessionToken_(user) {
  const now = Date.now();
  const payload = {
    u: user.username,
    n: user.displayName || user.username,
    iat: now,
    exp: now + CONFIG.SESSION_HOURS * 60 * 60 * 1000,
    nonce: Utilities.getUuid()
  };
  const body = Utilities.base64EncodeWebSafe(JSON.stringify(payload), Utilities.Charset.UTF_8).replace(/=+$/,'');
  const sig = sign_(body);
  return `${body}.${sig}`;
}

function requireSession_(token) {
  token = String(token || '');
  const parts = token.split('.');
  if (parts.length !== 2 || !constantTimeEquals_(sign_(parts[0]), parts[1])) throw new Error('Your session has expired. Please sign in again.');

  let payload;
  try { payload = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString()); }
  catch (e) { throw new Error('Your session has expired. Please sign in again.'); }
  if (!payload.u || !payload.exp || Date.now() > Number(payload.exp)) throw new Error('Your session has expired. Please sign in again.');

  const user = getLoginUsers_().find(u => u.username === String(payload.u).toLowerCase());
  if (!user) throw new Error('Your account is no longer authorized.');
  return user;
}

function sign_(body) {
  const secret = ensureAuthSecret_();
  const bytes = Utilities.computeHmacSha256Signature(body, secret, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/,'');
}

function constantTimeEquals_(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function getOrCreateSheet_(ss) {
  let sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(CONFIG.SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Date','Store','Total','Category','Card','Last 4','Person','Items','Notes','Receipt Image','Entered At','Entered By']);
    sheet.setFrozenRows(1);
    sheet.getRange(1,1,1,12).setFontWeight('bold');
    sheet.getRange('A:A').setNumberFormat('m/d/yyyy');
    sheet.getRange('C:C').setNumberFormat('$#,##0.00');
    sheet.autoResizeColumns(1,12);
  } else { ensureItemsColumn_(sheet); }
  return sheet;
}

function ensureItemsColumn_(sheet) {
  const lastCol = sheet.getLastColumn();
  if (lastCol < 1) return;
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  if (headers.includes('Items')) return;
  const notesIndex = headers.indexOf('Notes');
  if (notesIndex >= 0) {
    const insertBeforeColumn = notesIndex + 1;
    sheet.insertColumnBefore(insertBeforeColumn);
    sheet.getRange(1, insertBeforeColumn).setValue('Items').setFontWeight('bold');
  } else { sheet.getRange(1, lastCol + 1).setValue('Items').setFontWeight('bold'); }
}

function getOrCreateFolder_() {
  const folders = DriveApp.getFoldersByName(CONFIG.DRIVE_FOLDER_NAME);
  if (folders.hasNext()) return folders.next();
  return DriveApp.createFolder(CONFIG.DRIVE_FOLDER_NAME);
}

function saveImage_(folder, dataUrl, store, date) {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) throw new Error('Invalid receipt image.');
  const ext = mimeToExt_(match[1]);
  const safeStore = (store || 'receipt').replace(/[^a-z0-9-_]+/gi, '_').slice(0,40);
  const filename = `${date || 'unknown-date'}_${safeStore}_${Utilities.getUuid().slice(0,8)}.${ext}`;
  const blob = Utilities.newBlob(Utilities.base64Decode(match[2]), match[1], filename);
  return folder.createFile(blob).getUrl();
}

function validateReceipt_(form) {
  if (!form) throw new Error('Missing receipt data.');
  ['date','store','total','category','card','imageDataUrl'].forEach(k => {
    if (form[k] === undefined || form[k] === null || form[k] === '') throw new Error(`Missing ${k}.`);
  });
  if (isNaN(Number(form.total)) || Number(form.total) < 0) throw new Error('Total must be a valid amount.');
  if (form.last4 && !/^\d{4}$/.test(String(form.last4))) throw new Error('Last 4 must contain exactly four digits or be blank.');
}

function csvOrDefault_(value, fallback) {
  if (!value) return fallback;
  return value.split(',').map(s => s.trim()).filter(Boolean);
}

function normalizeItems_(items) {
  if (Array.isArray(items)) return items.map(x => String(x).trim()).filter(Boolean).join(', ');
  return String(items || '').split(/[,\n;]+/).map(x => x.trim()).filter(Boolean).join(', ');
}

function mimeToExt_(mime) {
  const map = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif'};
  return map[mime] || 'jpg';
}