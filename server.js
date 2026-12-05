const express = require('express');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 8000;
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) { console.error('FATAL: JWT_SECRET environment variable is required.'); process.exit(1); }
const SUPERADMIN_PASSWORD = process.env.SUPERADMIN_PASSWORD;

// 1. SECURITY LAYER: Helmet HTTP Security Headers
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

// 2. SECURITY LAYER: CORS Origin Control
app.use(cors());

// 3. SECURITY LAYER: Anti Brute-Force & Anti DDoS Rate Limiting
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15, // Max 15 login attempts per IP per 15 minutes
  message: { error: 'Too many login attempts. Please try again after 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 1000, // Max 1000 requests per minute for high-concurrency SaaS operations
  message: { error: 'API rate limit exceeded. Please slow down.' }
});

app.use('/api/auth/login', authLimiter);
app.use('/api/', apiLimiter);

app.use(express.json({ limit: '50mb' }));

// 4. SECURITY LAYER: Anti-Sniffing & Cache Control Headers
app.use((req, res, next) => {
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-XSS-Protection', '1; mode=block');
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  next();
});

// Serve only public web assets, never the database or server code.
// express.static on the repo root previously exposed db.json and eduflow.db.
app.use((req, res, next) => {
  const blocked = ['/db.json', '/eduflow.db', '/server.js', '/db.js', '/package.json', '/package-lock.json'];
  if (blocked.includes(req.path)) return res.status(404).send('Not found');
  next();
});
app.use(express.static(path.join(__dirname)));

// Explicit Static Page Route Handlers
app.get(['/', '/index.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get(['/dashboard', '/dashboard.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'dashboard.html'));
});

app.get(['/onboarding', '/onboarding.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'onboarding.html'));
});

// Helper Middleware to verify JWT tokens
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access token missing' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token' });
    req.user = user;
    next();
  });
}

// Helper Middleware to enforce Role-Based Access Control (RBAC)
function requireRole(allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Access denied. Required role: ${roles.join(' or ')}.` });
    }
    next();
  };
}

// Tenant helpers: the tenant is taken ONLY from the verified JWT.
// A client-supplied schoolId is honoured ONLY for superadmin, and only
// when it is explicitly passed. Everyone else is locked to their own tenant.
function tenantIdFromUser(req) {
  return (req.user && (req.user.schoolId || req.user.school_id)) || null;
}
function resolveTenant(req, requested) {
  if (req.user && req.user.role === 'superadmin') return requested || null;
  return tenantIdFromUser(req);
}
function requireTenant(req, res) {
  const t = tenantIdFromUser(req);
  if (!t) { res.status(403).json({ success: false, message: 'Tenant required.' }); return null; }
  return t;
}

// Record a successful login time on a users-table row. Never blocks login:
// a bookkeeping failure is swallowed, and an UPDATE matching no row is a
// harmless no-op (e.g. legacy accounts with no users row yet).
function recordUserLogin(userId) {
  if (!userId) return;
  try {
    db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(new Date().toISOString(), userId);
  } catch (e) { /* login must not fail because last-login bookkeeping failed */ }
}
// Find a users row by any of the caller's own identifiers (username/email/id)
// and record its login time. allowedRoles, when given, restricts which rows
// may be touched (used for the school-principal legacy login).
function recordLoginForIdentifiers(identifiers, allowedRoles) {
  for (const ident of identifiers || []) {
    if (!ident) continue;
    try {
      const key = String(ident).toLowerCase();
      const row = db.prepare("SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? OR LOWER(id) = ?").get(key, key, key);
      if (row && (!allowedRoles || allowedRoles.includes(row.role))) { recordUserLogin(row.id); return; }
    } catch (e) {}
  }
}

// ==================== AUTHENTICATION ENDPOINTS ====================

// Unified single sign-in gateway handler
function handleUnifiedLogin(req, res) {
  const identifier = req.body.identifier || req.body.username || req.body.email;
  const password = req.body.password;

  if (!identifier) {
    return res.status(400).json({ success: false, message: 'Login identifier is required.' });
  }

  const cleanId = String(identifier).trim();
  const cleanIdLower = cleanId.toLowerCase();
  const inputPassword = String(password || '').trim();

  // 1. SaaS Super-Admin Gateway
  if ((cleanIdLower === 'daheeru' || cleanIdLower === 'superadmin') && SUPERADMIN_PASSWORD && inputPassword === SUPERADMIN_PASSWORD) {
    const token = jwt.sign({ id: 'daheeru', role: 'superadmin', name: 'Daheeru' }, JWT_SECRET, { expiresIn: '8h' });
    return res.status(200).json({
      success: true,
      token,
      role: 'superadmin',
      user: { id: 'daheeru', role: 'superadmin', name: 'Daheeru' }
    });
  }

  // 2. Query Unified `users` Table
  try {
    const userQuery = db.prepare("SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? OR LOWER(id) = ?");
    const user = userQuery.get(cleanIdLower, cleanIdLower, cleanIdLower);

    if (user) {
      if (user.status === 'suspended' || user.status === 'inactive') {
        return res.status(403).json({ success: false, message: `Access Denied: User account status is currently ${user.status}.` });
      }

      // Verify School Tenant Status
      if (user.school_id && user.role !== 'superadmin') {
        const school = db.prepare("SELECT * FROM schools WHERE LOWER(id) = ? OR LOWER(email) = ?").get(user.school_id.toLowerCase(), user.school_id.toLowerCase());
        if (school && school.kycStatus === 'Rejected') {
          return res.status(403).json({
            success: false,
            message: 'Access Denied: Your school campus (KYC) is currently rejected by the Superadmin. Operations will be unlocked once approved.'
          });
        }
      }

      const isPasswordValid = bcrypt.compareSync(inputPassword, user.password_hash);
      if (isPasswordValid) {
        recordUserLogin(user.id);
        const token = jwt.sign(
          { id: user.id, school_id: user.school_id, schoolId: user.school_id, role: user.role, full_name: user.full_name, email: user.email },
          JWT_SECRET,
          { expiresIn: '8h' }
        );
        return res.status(200).json({
          success: true,
          token,
          role: user.role,
          schoolId: user.school_id,
          user: { id: user.id, school_id: user.school_id, role: user.role, full_name: user.full_name, email: user.email, username: user.username }
        });
      } else {
        return res.status(401).json({ success: false, message: 'Incorrect password entered.' });
      }
    }
  } catch (err) {
    console.warn("Unified users table lookup skipped, checking legacy models:", err.message);
  }

  // 3. School Admin (Principal) Legacy Authentication against DB
  const schoolQuery = db.prepare("SELECT * FROM schools WHERE LOWER(email) = ? OR LOWER(id) = ? OR LOWER(phone) = ?");
  const school = schoolQuery.get(cleanIdLower, cleanIdLower, cleanIdLower);
  
  if (school) {
    const isPasswordValid = bcrypt.compareSync(inputPassword, school.password);
    if (isPasswordValid) {
      recordLoginForIdentifiers([school.email], ['principal', 'admin']);
      if (school.kycStatus === 'Rejected') {
        return res.status(403).json({
          success: false,
          message: 'Access Denied: Your school campus (KYC) is currently rejected by the Superadmin. Operations will be unlocked once approved.'
        });
      }
      const token = jwt.sign({ id: school.id, role: 'principal', schoolId: school.id }, JWT_SECRET, { expiresIn: '8h' });
      return res.status(200).json({
        success: true,
        token,
        role: 'principal',
        schoolId: school.id,
        schoolName: school.name,
        user: { id: school.id, role: 'principal', school_id: school.id, schoolId: school.id, schoolName: school.name, email: school.email }
      });
    } else {
      return res.status(401).json({ success: false, message: 'Incorrect password entered for school account.' });
    }
  }

  // 4. Parent Portal Legacy Authentication against DB
  const parentQuery = db.prepare("SELECT * FROM parents WHERE LOWER(email) = ?");
  const parent = parentQuery.get(cleanIdLower);
  if (parent) {
    const isParentPassValid = bcrypt.compareSync(inputPassword, parent.password);
    if (isParentPassValid) {
      const childrenIds = JSON.parse(parent.children || '[]');
      const token = jwt.sign({ id: parent.email, role: 'parent', children: childrenIds }, JWT_SECRET, { expiresIn: '4h' });
      return res.status(200).json({
        success: true,
        token,
        role: 'parent',
        user: { id: parent.email, role: 'parent', email: parent.email, children: childrenIds }
      });
    } else {
      return res.status(401).json({ success: false, message: 'Incorrect passcode entered for parent account.' });
    }
  }

  // 5. Teacher (Form Master) Legacy Authentication against DB
  // Legacy teachers rows have no password column in the production schema,
  // so a missing password must fail closed, never crash the login (500).
  let teacher = null;
  try {
    const teacherQuery = db.prepare("SELECT * FROM teachers WHERE LOWER(email) = ? OR LOWER(id) = ?");
    teacher = teacherQuery.get(cleanIdLower, cleanIdLower);
  } catch (e) { teacher = null; }
  if (teacher) {
    const isTeacherPassValid = bcrypt.compareSync(inputPassword, teacher.password || '');
    if (isTeacherPassValid) {
      recordLoginForIdentifiers([teacher.email, teacher.id]);
      const tRole = (teacher.role === 'Form Master' || teacher.role === 'form_master') ? 'form_master' : 'teacher';
      const token = jwt.sign({ id: teacher.id, role: tRole, schoolId: teacher.schoolId, email: teacher.email }, JWT_SECRET, { expiresIn: '4h' });
      return res.status(200).json({
        success: true,
        token,
        role: tRole,
        user: { id: teacher.id, role: tRole, school_id: teacher.schoolId, schoolId: teacher.schoolId, email: teacher.email, name: teacher.name, assignedClass: teacher.assignedClass }
      });
    } else {
      return res.status(401).json({ success: false, message: 'Incorrect password entered for teacher account.' });
    }
  }

  // 6. Student Portal Legacy Authentication against DB
  // The students table has no rollNumber/password columns in the
  // production schema; a missing password must fail closed, never 500.
  let student = null;
  try {
    const studentQuery = db.prepare("SELECT * FROM students WHERE LOWER(id) = ? OR LOWER(roll) = ?");
    student = studentQuery.get(cleanIdLower, cleanIdLower);
  } catch (e) { student = null; }
  if (student) {
    const isStudentPassValid = student.password ? bcrypt.compareSync(inputPassword, student.password) : false;
    if (isStudentPassValid) {
      recordLoginForIdentifiers([student.roll, String(student.id)]);
      const token = jwt.sign({ id: student.id, role: 'student', schoolId: student.schoolId }, JWT_SECRET, { expiresIn: '4h' });
      return res.status(200).json({
        success: true,
        token,
        role: 'student',
        user: { id: student.id, role: 'student', school_id: student.schoolId, studentId: student.id, name: student.name, schoolId: student.schoolId }
      });
    } else {
      return res.status(401).json({ success: false, message: 'Incorrect passcode entered for student account.' });
    }
  }

  // 7. Reject Unregistered Accounts
  return res.status(401).json({ success: false, message: 'Invalid credentials or account does not exist in system database.' });
}

app.post('/api/auth/login', handleUnifiedLogin);
app.post('/api/login', handleUnifiedLogin);

// ==================== PRINCIPAL USER CREATION PIPELINE ====================
function handlePrincipalCreateUser(req, res) {
  const {
    fullName, full_name,
    username, email,
    password,
    role,
    schoolId, school_id,
    assigned_subjects, subjectsAssigned, subject,
    assigned_classes, classAssigned,
    assigned_class_id, class_id,
    assigned_arm_id, arm_id,
    admission_no, rollNumber,
    parent_id, guardianPhone
  } = req.body;

  const nameInput = (fullName || full_name || '').trim();
  const userInput = (username || email || admission_no || rollNumber || '').trim();
  const passInput = String(password || '').trim();
  const roleInput = String(role || '').trim().toLowerCase().replace(/\s+/g, '_');

  // 1. Validation of Required Basic Fields
  if (!nameInput || !userInput || !passInput || !roleInput) {
    return res.status(400).json({ success: false, message: 'Full name, username/email, role, and password are required.' });
  }

  if (passInput.length < 4) {
    return res.status(400).json({ success: false, message: 'Password must be at least 4 characters long.' });
  }

  // Normalize Role String
  const validRoles = ['principal', 'admin', 'form_master', 'teacher', 'student', 'parent'];
  let normRole = roleInput;
  if (normRole === 'admin') normRole = 'principal';
  if (!validRoles.includes(normRole)) {
    return res.status(400).json({ success: false, message: `Invalid role specified. Must be one of: ${validRoles.join(', ')}` });
  }

  // 2. Strict Role-Specific Field Validations
  const subjs = assigned_subjects || subjectsAssigned || subject;
  const classes = assigned_classes || classAssigned;
  const classId = assigned_class_id || class_id || classAssigned;
  const armId = assigned_arm_id || arm_id;

  if (normRole === 'teacher') {
    if (!subjs || (Array.isArray(subjs) && subjs.length === 0)) {
      return res.status(400).json({ success: false, message: 'Validation Failed: Teachers must be assigned at least one subject (assigned_subjects).' });
    }
    if (!classes || (Array.isArray(classes) && classes.length === 0)) {
      return res.status(400).json({ success: false, message: 'Validation Failed: Teachers must be assigned at least one target class (assigned_classes).' });
    }
  }

  if (normRole === 'form_master') {
    if (!classId) {
      return res.status(400).json({ success: false, message: 'Validation Failed: Form Masters require an assigned class ID (assigned_class_id).' });
    }
  }

  if (normRole === 'student') {
    if (!classId) {
      return res.status(400).json({ success: false, message: 'Validation Failed: Students require an assigned class (class_id).' });
    }
  }

  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required.' });
  if (roleInput === 'superadmin') return res.status(403).json({ success: false, message: 'Cannot create a superadmin account via this endpoint.' });
  if ((normRole === 'principal' || normRole === 'admin') && req.user.role !== 'superadmin') {
    return res.status(403).json({ success: false, message: 'Only a superadmin can create a principal account.' });
  }
  const cleanUsername = userInput.toLowerCase();
  const activeSchoolId = resolveTenant(req, schoolId || school_id);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required.' });

  // 3. Single-Pass Password Hashing
  const hashedPassword = bcrypt.hashSync(passInput, 10);

  console.log("[SECURITY AUDIT] Saving user to database:", { username: userInput, role: normRole, school_id: activeSchoolId });
  console.log("[SECURITY AUDIT] Generated bcrypt hash prefix:", hashedPassword.substring(0, 15) + "...");

  // 4. Duplicate Check
  try {
    const existingUser = db.prepare("SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? OR LOWER(id) = ?").get(cleanUsername, cleanUsername, cleanUsername);
    if (existingUser) {
      return res.status(400).json({ success: false, message: `Duplicate Record: User "${userInput}" is already registered.` });
    }
  } catch (err) {
    console.warn("Skipped unified users table duplicate check:", err.message);
  }

  const now = new Date().toISOString();
  const userId = userInput;

  // 5. Atomic Insertion via Transaction
  try {
    db.exec('BEGIN TRANSACTION');

    // Insert into `users` Table
    const userEmail = cleanUsername.includes('@') ? cleanUsername : `${cleanUsername}@eduflow.ng`;
    try {
      const stmtUser = db.prepare(`
        INSERT INTO users (id, school_id, full_name, username, email, password_hash, role, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmtUser.run(userId, activeSchoolId, nameInput, userInput, userEmail, hashedPassword, normRole, 'active', now);
    } catch(e) { console.warn("Failed inserting into users table:", e.message); }

    // Insert into `assignments` Table
    try {
      const stmtAssign = db.prepare(`
        INSERT INTO assignments (user_id, school_id, role, assigned_class_id, assigned_arm_id, assigned_subjects, assigned_classes, admission_no, parent_id, metadata, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmtAssign.run(
        userId,
        activeSchoolId,
        normRole,
        classId || null,
        armId || null,
        JSON.stringify(Array.isArray(subjs) ? subjs : [subjs || 'General']),
        JSON.stringify(Array.isArray(classes) ? classes : [classes || 'General']),
        admission_no || userInput || null,
        parent_id || null,
        JSON.stringify({ classAssigned: classes, subjectsAssigned: subjs }),
        now
      );
    } catch(e) { console.warn("Failed inserting into assignments table:", e.message); }

    // Synchronize into legacy tables for complete UI backwards compatibility
    if (normRole === 'teacher' || normRole === 'form_master') {
      try {
        db.prepare(`
          INSERT INTO teachers (id, name, email, role, assignedClass, subject, schoolId, password, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          userId,
          nameInput,
          userEmail,
          normRole === 'form_master' ? 'Form Master' : 'Teacher',
          classId || 'General',
          Array.isArray(subjs) ? subjs.join(', ') : (subjs || 'Mathematics'),
          activeSchoolId,
          hashedPassword,
          now
        );
      } catch(e) {}
    } else if (normRole === 'student') {
      try {
        db.prepare(`
          INSERT INTO students (id, rollNumber, name, class, gender, guardianPhone, fees, results, schoolId, password, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          userId,
          userId,
          nameInput,
          classId || 'JSS 1',
          'Unspecified',
          guardianPhone || '08012345678',
          JSON.stringify({ tuition: { amount: 45000, paid: false }, pta: { amount: 5000, paid: false } }),
          JSON.stringify({}),
          activeSchoolId,
          hashedPassword,
          now
        );
      } catch(e) {}
    } else if (normRole === 'parent') {
      try {
        db.prepare(`
          INSERT INTO parents (email, password, children)
          VALUES (?, ?, ?)
        `).run(userEmail, hashedPassword, JSON.stringify([parent_id || 1]));
      } catch(e) {}
    }

    db.exec('COMMIT');

    console.log(`[ATOMIC USER CREATION SUCCESS] Role: ${normRole}, Name: ${nameInput}, ID: ${userId}, School: ${activeSchoolId}`);
    return res.status(201).json({
      success: true,
      message: `${normRole.toUpperCase()} account for "${nameInput}" created and activated successfully.`,
      user: {
        id: userId,
        school_id: activeSchoolId,
        full_name: nameInput,
        username: userInput,
        email: userEmail,
        role: normRole,
        status: 'active',
        created_at: now
      }
    });

  } catch (err) {
    try { db.exec('ROLLBACK'); } catch(e) {}
    console.error("Atomic transaction failed creating user:", err);
    return res.status(500).json({ success: false, message: 'Database transaction error creating user account: ' + err.message });
  }
}

app.post('/api/principal/create-user', authenticateToken, requireRole(['principal', 'admin', 'superadmin']), handlePrincipalCreateUser);

// PATCH: Edit a login account in place — role, assigned class and subjects.
// Username / id can never be changed here, so no collision is possible.
// Same tenant scoping and privilege checks as the status endpoint.
app.patch('/api/users/:id', authenticateToken, requireRole(['principal', 'admin', 'superadmin']), (req, res) => {
  const lookup = String(req.params.id || '').toLowerCase();
  let target = null;
  try {
    target = db.prepare("SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? OR LOWER(id) = ?").get(lookup, lookup, lookup);
  } catch (e) { target = null; }
  if (!target) return res.status(404).json({ success: false, message: 'User account not found.' });
  if (req.user.role !== 'superadmin') {
    const tenant = tenantIdFromUser(req);
    if (!tenant || (target.school_id || '') !== tenant) {
      return res.status(403).json({ success: false, message: 'You can only change accounts in your own school.' });
    }
  }
  const callerIds = [req.user.id, req.user.username, req.user.email].filter(Boolean).map(v => String(v).toLowerCase());
  const targetIds = [target.id, target.username, target.email].filter(Boolean).map(v => String(v).toLowerCase());
  const isSelf = callerIds.some(id => targetIds.includes(id));
  if (target.role === 'superadmin') {
    return res.status(403).json({ success: false, message: 'Superadmin accounts cannot be changed here.' });
  }

  // Role: same normalisation / validation as account creation.
  const validRoles = ['principal', 'admin', 'form_master', 'teacher', 'student', 'parent'];
  let newRole = target.role;
  if (req.body && req.body.role !== undefined && req.body.role !== null && String(req.body.role).trim() !== '') {
    let normRole = String(req.body.role).trim().toLowerCase().replace(/\s+/g, '_');
    if (normRole === 'admin') normRole = 'principal';
    if (normRole === 'superadmin') return res.status(403).json({ success: false, message: 'Cannot create a superadmin account via this endpoint.' });
    if (!validRoles.includes(normRole)) return res.status(400).json({ success: false, message: `Invalid role specified. Must be one of: ${validRoles.join(', ')}` });
    if ((normRole === 'principal' || normRole === 'admin') && req.user.role !== 'superadmin') {
      return res.status(403).json({ success: false, message: 'Only a superadmin can assign a principal account.' });
    }
    if (isSelf && normRole !== target.role) {
      return res.status(403).json({ success: false, message: 'You cannot change your own role.' });
    }
    newRole = normRole;
  }

  // Existing assignment, for defaults when only some fields are supplied.
  let existingAssign = null;
  try {
    existingAssign = db.prepare("SELECT * FROM assignments WHERE user_id = ? ORDER BY id DESC").get(target.id);
  } catch (e) { existingAssign = null; }
  const parseList = (v) => {
    if (v === undefined || v === null || v === '') return null;
    if (Array.isArray(v)) return v;
    try { const p = JSON.parse(v); if (Array.isArray(p)) return p; } catch (e) {}
    return String(v).split(',').map(s => s.trim()).filter(Boolean);
  };
  const body = req.body || {};
  const newSubjects = parseList(body.assigned_subjects ?? body.subjectsAssigned ?? body.subject);
  const newClasses = parseList(body.assigned_classes ?? body.classAssigned ?? body.assigned_class);
  const newClassId = body.assigned_class_id ?? body.class_id ?? (newClasses && newClasses[0]) ?? null;
  const oldSubjects = existingAssign ? parseList(existingAssign.assigned_subjects) : null;
  const oldClasses = existingAssign ? parseList(existingAssign.assigned_classes) : null;
  const effSubjects = newSubjects || oldSubjects;
  const effClasses = newClasses || oldClasses;
  const effClassId = newClassId || (existingAssign ? existingAssign.assigned_class_id : null) || (effClasses && effClasses[0]) || null;

  // Per-role required fields, same rules as creation.
  if (newRole === 'teacher') {
    if (!effSubjects || effSubjects.length === 0) return res.status(400).json({ success: false, message: 'Validation Failed: Teachers must be assigned at least one subject (assigned_subjects).' });
    if (!effClasses || effClasses.length === 0) return res.status(400).json({ success: false, message: 'Validation Failed: Teachers must be assigned at least one target class (assigned_classes).' });
  }
  if (newRole === 'form_master' && !effClassId) {
    return res.status(400).json({ success: false, message: 'Validation Failed: Form Masters require an assigned class ID (assigned_class_id).' });
  }
  if (newRole === 'student' && !effClassId) {
    return res.status(400).json({ success: false, message: 'Validation Failed: Students require an assigned class (class_id).' });
  }

  const now = new Date().toISOString();
  try {
    db.prepare("UPDATE users SET role = ? WHERE id = ?").run(newRole, target.id);
    const subjJson = JSON.stringify(effSubjects || ['General']);
    const clsJson = JSON.stringify(effClasses || ['General']);
    let updated = null;
    try {
      updated = db.prepare("UPDATE assignments SET role = ?, assigned_class_id = ?, assigned_subjects = ?, assigned_classes = ? WHERE user_id = ?").run(newRole, effClassId || null, subjJson, clsJson, target.id);
    } catch (e) { updated = null; }
    if (!updated || updated.changes === 0) {
      try {
        db.prepare("INSERT INTO assignments (user_id, school_id, role, assigned_class_id, assigned_arm_id, assigned_subjects, assigned_classes, admission_no, parent_id, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(target.id, target.school_id, newRole, effClassId || null, null, subjJson, clsJson, target.id, null, JSON.stringify({}), now);
      } catch (e) {}
    }
    // Keep the legacy teacher / student rows in step (best effort).
    try {
      const tRow = db.prepare("SELECT * FROM teachers WHERE LOWER(id) = ? OR LOWER(email) = ?").get(String(target.id).toLowerCase(), String(target.email || '').toLowerCase());
      if (tRow && (newRole === 'teacher' || newRole === 'form_master')) {
        db.prepare("UPDATE teachers SET role = ?, assignedClass = ?, subject = ? WHERE id = ?").run(newRole === 'form_master' ? 'Form Master' : 'Teacher', effClassId || tRow.assignedClass, (effSubjects || []).join(', ') || tRow.subject, tRow.id);
      }
    } catch (e) {}
    try {
      const sRow = db.prepare("SELECT * FROM students WHERE LOWER(roll) = ? OR CAST(id AS TEXT) = ?").get(String(target.id).toLowerCase(), String(target.id));
      if (sRow && newRole === 'student' && effClassId) {
        db.prepare("UPDATE students SET class = ? WHERE id = ?").run(effClassId, sRow.id);
      }
    } catch (e) {}
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to update account.' });
  }
  return res.status(200).json({
    success: true,
    message: 'Account updated.',
    user: { id: target.id, school_id: target.school_id, full_name: target.full_name, username: target.username, email: target.email, role: newRole, status: target.status || 'active', created_at: target.created_at || null, last_login_at: target.last_login_at || null },
    assigned: { class: effClassId, subjects: effSubjects || [], classes: effClasses || [] }
  });
});

// PATCH: Activate / suspend a login account (Users directory status control).
// Status only — this endpoint cannot change roles or anything else.
app.patch('/api/users/:id/status', authenticateToken, requireRole(['principal', 'admin', 'superadmin']), (req, res) => {
  const newStatus = String((req.body && req.body.status) || '').trim().toLowerCase();
  if (newStatus !== 'active' && newStatus !== 'suspended') {
    return res.status(400).json({ success: false, message: "Invalid status. Must be 'active' or 'suspended'." });
  }
  const lookup = String(req.params.id || '').toLowerCase();
  let target = null;
  try {
    target = db.prepare("SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? OR LOWER(id) = ?").get(lookup, lookup, lookup);
  } catch (e) { target = null; }
  if (!target) return res.status(404).json({ success: false, message: 'User account not found.' });
  // Tenant scope: non-superadmins may only change accounts in their own school.
  if (req.user.role !== 'superadmin') {
    const tenant = tenantIdFromUser(req);
    if (!tenant || (target.school_id || '') !== tenant) {
      return res.status(403).json({ success: false, message: 'You can only change accounts in your own school.' });
    }
  }
  // Never suspend your own account, and never touch a superadmin account.
  const callerIds = [req.user.id, req.user.username, req.user.email].filter(Boolean).map(v => String(v).toLowerCase());
  const targetIds = [target.id, target.username, target.email].filter(Boolean).map(v => String(v).toLowerCase());
  if (callerIds.some(id => targetIds.includes(id))) {
    return res.status(403).json({ success: false, message: 'You cannot change your own account status.' });
  }
  if (target.role === 'superadmin') {
    return res.status(403).json({ success: false, message: 'Superadmin accounts cannot be changed here.' });
  }
  try {
    db.prepare("UPDATE users SET status = ? WHERE id = ?").run(newStatus, target.id);
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to update account status.' });
  }
  return res.status(200).json({
    success: true,
    message: newStatus === 'suspended' ? 'Account suspended. They will not be able to log in until reactivated.' : 'Account reactivated.',
    user: { id: target.id, school_id: target.school_id, full_name: target.full_name, username: target.username, email: target.email, role: target.role, status: newStatus, created_at: target.created_at || null, last_login_at: target.last_login_at || null }
  });
});
// NOTE: the old unauthenticated aliases /api/principal/create-account and
// /api/users/create were removed: they allowed anyone to create a principal
// for any tenant. Frontend must use /api/principal/create-user with a token.

// ==================== UNIFIED BULK STUDENT CSV IMPORT ENGINE ====================
app.post('/api/principal/students/bulk-import', authenticateToken, requireRole(['principal', 'admin', 'superadmin']), (req, res) => {
  // Tenant comes only from the verified JWT (authenticateToken already ran).
  // A superadmin may pass schoolId explicitly; anyone else is locked to theirs.
  let activeSchoolId = resolveTenant(req, req.body.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required.' });

  const rawStudents = req.body.students || req.body.rows || (Array.isArray(req.body) ? req.body : []);

  if (!Array.isArray(rawStudents) || rawStudents.length === 0) {
    return res.status(400).json({ success: false, message: 'Validation Failed: Payload must contain a non-empty array of student records.' });
  }

  const credentialsPreview = [];
  const errors = [];
  let importedCount = 0;

  try {
    db.exec('BEGIN IMMEDIATE');

    // 1. Compliant `students` table statement (6 columns matching SQLite schema)
    const insertStudentStmt = db.prepare(`
      INSERT INTO students (schoolId, name, class, roll, grades, fees)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    // 2. Compliant `users` table statement (9 columns matching SQLite schema)
    const insertUserStmt = db.prepare(`
      INSERT OR REPLACE INTO users (id, school_id, full_name, username, email, password_hash, role, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'student', 'active', ?)
    `);

    let currentMaxRoll = 0;
    try {
      const countRes = db.prepare("SELECT COUNT(*) as cnt FROM students WHERE schoolId = ?").get(activeSchoolId);
      currentMaxRoll = (countRes && (countRes.cnt || countRes.count)) || 0;
    } catch(e) {}

    const nowYear = new Date().getFullYear();
    const nowIso = new Date().toISOString();

    rawStudents.forEach((st, idx) => {
      const rowNum = idx + 1;
      const firstName = (st.first_name || st.firstname || st.firstName || st.name || 'Student').trim();
      const lastName = (st.last_name || st.lastname || st.lastName || '').trim();
      const otherName = (st.other_name || st.othername || st.otherName || '').trim();

      let fullName = `${firstName} ${lastName} ${otherName}`.trim();
      if (!fullName || fullName.toLowerCase() === 'student') {
        fullName = `Enrolled Student #${currentMaxRoll + idx + 1}`;
      }

      const className = (st.class_name || st.classname || st.className || st.class || 'JSS 1').trim();
      const armName = (st.arm_name || st.armname || st.armName || st.arm || 'Gold').trim();
      const fullClass = `${className} ${armName}`.trim();

      // Normalize Admission Number
      let admissionNo = (st.admission_no || st.admissionno || st.admissionNo || st.roll || '').trim();
      if (!admissionNo) {
        const seqNo = String(currentMaxRoll + idx + 1).padStart(4, '0');
        admissionNo = `SCH-${nowYear}-${seqNo}`;
      }

      // Default Passcode
      const randomPassNum = Math.floor(1000 + Math.random() * 9000);
      const tempPassword = `Eduflow-${randomPassNum}`;
      const hashedPassword = bcrypt.hashSync(tempPassword, 10);

      // Insert Student Record into SQLite DB
      insertStudentStmt.run(
        activeSchoolId,
        fullName,
        fullClass,
        admissionNo,
        JSON.stringify({}),
        JSON.stringify({})
      );

      // Insert User Credential Record into SQLite DB
      try {
        const userId = `usr_${activeSchoolId}_${admissionNo.toLowerCase().replace(/[^\w]/g, '_')}`;
        const userEmail = `${admissionNo.toLowerCase().replace(/[^\w]/g, '_')}@${activeSchoolId}.eduflow.ng`;
        insertUserStmt.run(
          userId,
          activeSchoolId,
          fullName,
          admissionNo.toLowerCase(),
          userEmail,
          hashedPassword,
          nowIso
        );
      } catch(e) {}

      importedCount++;
      credentialsPreview.push({
        name: fullName,
        admission_no: admissionNo,
        class: fullClass,
        temp_password: tempPassword
      });
    });

    db.exec('COMMIT');

    console.log(`[BULK IMPORT SUCCESS] Successfully imported ${importedCount} student records for campus: ${activeSchoolId}`);

    return res.status(200).json({
      success: true,
      message: `Successfully imported ${importedCount} students into database.`,
      imported_count: importedCount,
      credentials_preview: credentialsPreview
    });

  } catch (err) {
    try { db.exec('ROLLBACK'); } catch(e) {}
    console.error("[BULK IMPORT TRANSACTION ERROR]", err);
    return res.status(500).json({ success: false, message: 'Database transaction failed: ' + err.message });
  }
});

// ==================== TUITION BILLING, DEBTOR TRACKING & RECEIPT APIS ====================

// 1. Fee Structure Configurator Endpoint
app.post('/api/finance/fee-structure', authenticateToken, requireRole(['principal', 'admin', 'superadmin']), (req, res) => {
  const activeSchoolId = resolveTenant(req, req.body.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  const { class_id, academic_session, term, fee_category, amount, is_compulsory } = req.body;

  if (!fee_category || !amount) {
    return res.status(400).json({ success: false, message: 'Validation Failed: Category and amount are required.' });
  }

  const now = new Date().toISOString();
  try {
    const stmt = db.prepare(`
      INSERT INTO fee_structures (school_id, class_id, academic_session, term, fee_category, amount, is_compulsory, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(activeSchoolId, class_id || 'All', academic_session || '2025/2026', term || 'First Term', fee_category, parseFloat(amount), is_compulsory ? 1 : 0, now);
    return res.status(201).json({ success: true, message: 'Fee line-item configured successfully.' });
  } catch(err) {
    return res.status(500).json({ success: false, message: 'Database error saving fee structure: ' + err.message });
  }
});

app.get('/api/finance/fee-structure', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  try {
    const rows = db.prepare("SELECT * FROM fee_structures WHERE school_id = ?").all(activeSchoolId);
    return res.json({ success: true, fee_structures: rows });
  } catch(err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// 2. Batch Bill Generation Endpoint
app.post('/api/finance/generate-term-invoices', authenticateToken, requireRole(['principal', 'admin', 'superadmin']), (req, res) => {
  const activeSchoolId = resolveTenant(req, req.body.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  const session = req.body.academic_session || '2025/2026';
  const term = req.body.term || 'First Term';
  const targetClass = req.body.class_id;

  const now = new Date().toISOString();
  const year = new Date().getFullYear();

  try {
    let students = [];
    if (targetClass) {
      students = db.prepare("SELECT * FROM students WHERE schoolId = ? AND class LIKE ?").all(activeSchoolId, `%${targetClass}%`);
    } else {
      students = db.prepare("SELECT * FROM students WHERE schoolId = ?").all(activeSchoolId);
    }

    if (students.length === 0) {
      return res.status(400).json({ success: false, message: 'No active students found to generate invoices for.' });
    }

    db.exec('BEGIN TRANSACTION');
    let generatedCount = 0;

    students.forEach(st => {
      const studentId = String(st.roll || st.id);
      const existing = db.prepare("SELECT id FROM student_invoices WHERE school_id = ? AND student_id = ? AND academic_session = ? AND term = ?").get(activeSchoolId, studentId, session, term);

      if (!existing) {
        // Calculate fee total
        let totalBilled = 150000.00;
        try {
          const fees = db.prepare("SELECT SUM(amount) as total FROM fee_structures WHERE school_id = ? AND (class_id = 'All' OR class_id = ?) AND (term = 'All' OR term = ?)").get(activeSchoolId, st.class, term);
          if (fees && fees.total && fees.total > 0) totalBilled = fees.total;
        } catch(e) {}

        const invoiceNum = `INV-${year}-${Math.floor(10000 + Math.random() * 90000)}`;
        const stmt = db.prepare(`
          INSERT INTO student_invoices (school_id, student_id, class_id, academic_session, term, invoice_number, total_billed, amount_paid, balance_due, payment_status, due_date, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 0.0, ?, 'unpaid', ?, ?, ?)
        `);
        stmt.run(activeSchoolId, studentId, st.class, session, term, invoiceNum, totalBilled, totalBilled, `${year}-09-30`, now, now);
        generatedCount++;
      }
    });

    db.exec('COMMIT');
    return res.json({ success: true, message: `Successfully generated ${generatedCount} term invoices.`, generated_count: generatedCount });
  } catch(err) {
    try { db.exec('ROLLBACK'); } catch(e) {}
    return res.status(500).json({ success: false, message: 'Invoice generation error: ' + err.message });
  }
});

// 3. Record Payment Endpoint (Atomic SQL Transaction + Print Receipt Object)
app.post('/api/finance/record-payment', authenticateToken, requireRole(['principal', 'admin', 'superadmin']), (req, res) => {
  const activeSchoolId = resolveTenant(req, req.body.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  const cashierId = (req.user && req.user.username) || 'Bursar / Admin';
  const { invoice_id, amount_paid, payment_method, payment_reference, notes, payment_date } = req.body;

  const numericAmount = parseFloat(amount_paid);
  if (!invoice_id || isNaN(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({ success: false, message: 'Validation Failed: Valid invoice ID and payment amount are required.' });
  }

  const now = payment_date || new Date().toISOString();
  const year = new Date().getFullYear();

  try {
    db.exec('BEGIN TRANSACTION');

    const invoice = db.prepare("SELECT * FROM student_invoices WHERE id = ? OR invoice_number = ?").get(invoice_id, invoice_id);
    if (!invoice) {
      db.exec('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Invoice record not found in database.' });
    }

    const receiptNum = `RCP-${year}-${Math.floor(100000 + Math.random() * 900000)}`;

    // 1. Insert Payment Transaction Record
    const stmtTx = db.prepare(`
      INSERT INTO payment_transactions (school_id, invoice_id, student_id, receipt_number, amount_paid, payment_method, payment_reference, received_by, payment_date, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmtTx.run(activeSchoolId, invoice.id, invoice.student_id, receiptNum, numericAmount, payment_method || 'bank_transfer', payment_reference || 'REF-POS-DIRECT', cashierId, now, notes || '');

    // 2. Update Student Invoice Ledger
    const updatedPaid = invoice.amount_paid + numericAmount;
    const updatedBalance = invoice.total_billed - updatedPaid;
    let newStatus = 'partial';
    if (updatedBalance <= 0) newStatus = 'paid';
    else if (updatedPaid <= 0) newStatus = 'unpaid';

    db.prepare(`
      UPDATE student_invoices
      SET amount_paid = ?, balance_due = ?, payment_status = ?, updated_at = ?
      WHERE id = ?
    `).run(updatedPaid, Math.max(0, updatedBalance), newStatus, now, invoice.id);

    // 3. Fetch Student & School Profile for Receipt
    let studentName = `Student (${invoice.student_id})`;
    let parentName = `Parent / Sponsor`;
    try {
      const stRow = db.prepare("SELECT * FROM students WHERE roll = ? OR id = ?").get(invoice.student_id, invoice.student_id);
      if (stRow) studentName = stRow.name;
    } catch(e) {}

    let schoolName = 'Eduflow International Academy';
    try {
      const sch = db.prepare("SELECT name FROM schools WHERE id = ?").get(activeSchoolId);
      if (sch && sch.name) schoolName = sch.name;
    } catch(e) {}

    db.exec('COMMIT');

    const receiptObject = {
      receipt_number: receiptNum,
      invoice_number: invoice.invoice_number,
      payment_date: now,
      student_name: studentName,
      admission_no: invoice.student_id,
      class: invoice.class_id,
      parent_name: parentName,
      amount_paid: numericAmount,
      previous_paid: invoice.amount_paid,
      total_billed: invoice.total_billed,
      balance_due: Math.max(0, updatedBalance),
      payment_method: payment_method || 'Bank Transfer',
      payment_reference: payment_reference || 'REF-POS-DIRECT',
      cashier: cashierId,
      school_name: schoolName
    };

    return res.status(201).json({
      success: true,
      message: 'Payment successfully recorded and committed to database.',
      receipt: receiptObject
    });

  } catch(err) {
    try { db.exec('ROLLBACK'); } catch(e) {}
    console.error("Payment recording transaction error:", err);
    return res.status(500).json({ success: false, message: 'Payment transaction failed: ' + err.message });
  }
});

// 4. Debtors Tracking API
app.get('/api/finance/debtors', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  const filterClass = req.query.class;
  const minDebt = parseFloat(req.query.minDebt || 0);

  try {
    let sql = `
      SELECT i.*, s.name as student_name, s.class as student_class
      FROM student_invoices i
      LEFT JOIN students s ON (i.student_id = s.roll OR i.student_id = s.id)
      WHERE i.school_id = ? AND i.balance_due > ?
    `;
    const params = [activeSchoolId, minDebt];

    if (filterClass) {
      sql += " AND (i.class_id LIKE ? OR s.class LIKE ?)";
      params.push(`%${filterClass}%`, `%${filterClass}%`);
    }

    const debtors = db.prepare(sql).all(...params);
    return res.json({ success: true, debtors_count: debtors.length, debtors });
  } catch(err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// 5. Finance Overview Stats Endpoint
app.get('/api/finance/overview-stats', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  try {
    const stats = db.prepare(`
      SELECT 
        COALESCE(SUM(total_billed), 0.0) as total_expected,
        COALESCE(SUM(amount_paid), 0.0) as total_collected,
        COALESCE(SUM(balance_due), 0.0) as total_outstanding,
        COUNT(CASE WHEN balance_due > 0 THEN 1 END) as debtors_count
      FROM student_invoices
      WHERE school_id = ?
    `).get(activeSchoolId);

    return res.json({ success: true, stats });
  } catch(err) {
    return res.status(500).json({ success: false, stats: { total_expected: 0, total_collected: 0, total_outstanding: 0, debtors_count: 0 } });
  }
});

// 6. Student ID Cards Data Fetch API
app.get('/api/students/id-cards', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  const filterClass = req.query.class;
  const rawStudentIds = req.query.studentIds;

  try {
    let sql = "SELECT * FROM students WHERE schoolId = ?";
    const params = [activeSchoolId];

    if (filterClass) {
      sql += " AND class LIKE ?";
      params.push(`%${filterClass}%`);
    }

    let rows = db.prepare(sql).all(...params);

    // Enforce strict multi-tenant scoping (never leak other school's students)
    if (rawStudentIds) {
      const idSet = new Set(rawStudentIds.split(',').map(s => s.trim().toLowerCase()));
      rows = rows.filter(r => idSet.has(String(r.roll).toLowerCase()) || idSet.has(String(r.id).toLowerCase()));
    }

    // Fetch Full School Branding Profile
    let schoolName = 'Eduflow International Academy';
    let schoolAddress = 'Azare Campus, Bauchi State, Nigeria';
    let schoolPhone = '+234 803 123 4567';
    let schoolEmail = 'admin@eduflow.com';
    let schoolLogo = '/assets/default-school-logo.png';
    let schoolMotto = 'Knowledge, Discipline & Excellence';
    let primaryColor = '#5B4FE0';
    let secondaryColor = '#10B981';

    try {
      const sch = db.prepare("SELECT * FROM schools WHERE id = ?").get(activeSchoolId);
      if (sch) {
        if (sch.name) schoolName = sch.name;
        if (sch.address) schoolAddress = sch.address;
        if (sch.phone) schoolPhone = sch.phone;
        if (sch.email) schoolEmail = sch.email;
        if (sch.logo) schoolLogo = sch.logo;

        if (sch.config) {
          try {
            const cfg = JSON.parse(sch.config);
            if (cfg.motto) schoolMotto = cfg.motto;
            if (cfg.primary_color) primaryColor = cfg.primary_color;
            if (cfg.secondary_color) secondaryColor = cfg.secondary_color;
          } catch(e) {}
        }
      }
    } catch(e) {}

    const mappedStudents = rows.map(r => {
      const parts = (r.class || 'JSS 1 Gold').split(' ');
      const armName = parts.length > 1 ? parts.slice(1).join(' ') : 'Gold';
      const className = parts[0] || 'JSS 1';

      return {
        id: r.id,
        full_name: r.name,
        admission_no: r.roll || `SCH-2026-${String(r.id).padStart(4, '0')}`,
        class_name: className,
        arm_name: armName,
        dob: '2012-05-14',
        blood_group: 'O+',
        session: '2025/2026',
        expiry_date: '31-AUG-2026',
        emergency_phone: schoolPhone,
        passport_url: r.passport_url || ''
      };
    });

    return res.json({
      success: true,
      school: {
        name: schoolName,
        address: schoolAddress,
        phone: schoolPhone,
        email: schoolEmail,
        logo_url: schoolLogo,
        motto: schoolMotto,
        primary_color: primaryColor,
        secondary_color: secondaryColor
      },
      students: mappedStudents
    });

  } catch(err) {
    return res.status(500).json({ success: false, message: 'Database error fetching ID card records: ' + err.message });
  }
});

// 6b. Principal School Profile Endpoint
app.get('/api/principal/school-profile', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  try {
    const sch = db.prepare("SELECT * FROM schools WHERE id = ?").get(activeSchoolId);
    let school_name = 'Eduflow International Academy';
    let address = 'Azare Campus, Bauchi State, Nigeria';
    let phone_number = '+234 803 123 4567';
    let email = 'admin@eduflow.com';
    let logo_url = '/assets/default-school-logo.png';
    let motto = 'Knowledge, Discipline & Excellence';
    let primary_color = '#5B4FE0';
    let secondary_color = '#10B981';

    if (sch) {
      if (sch.name) school_name = sch.name;
      if (sch.address) address = sch.address;
      if (sch.phone) phone_number = sch.phone;
      if (sch.email) email = sch.email;
      if (sch.logo) logo_url = sch.logo;

      if (sch.config) {
        try {
          const cfg = JSON.parse(sch.config);
          if (cfg.motto) motto = cfg.motto;
          if (cfg.primary_color) primary_color = cfg.primary_color;
          if (cfg.secondary_color) secondary_color = cfg.secondary_color;
        } catch(e) {}
      }
    }

    return res.json({
      success: true,
      school_profile: {
        school_id: activeSchoolId,
        school_name,
        motto,
        logo_url,
        primary_color,
        secondary_color,
        address,
        phone_number,
        email
      }
    });
  } catch(err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// 7. Targeted Debtor Broadcast Query Endpoint
app.get('/api/finance/debtors/broadcast-targets', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  const filterClass = req.query.class;
  const minDebt = parseFloat(req.query.minDebt || 0);

  try {
    let sql = `
      SELECT i.*, s.name as student_name, s.class as student_class, s.roll as student_roll
      FROM student_invoices i
      LEFT JOIN students s ON (i.student_id = s.roll OR i.student_id = s.id)
      WHERE i.school_id = ? AND i.balance_due > ?
    `;
    const params = [activeSchoolId, minDebt];

    if (filterClass) {
      sql += " AND (i.class_id LIKE ? OR s.class LIKE ?)";
      params.push(`%${filterClass}%`, `%${filterClass}%`);
    }

    const rows = db.prepare(sql).all(...params);

    // Fetch school bank details
    let schoolName = 'Eduflow International Academy';
    let bankName = 'First Bank of Nigeria';
    let accountName = 'Eduflow Academy Operations';
    let accountNumber = '2039810293';

    try {
      const sch = db.prepare("SELECT name, bankName, accountName, accountNumber FROM schools WHERE id = ?").get(activeSchoolId);
      if (sch) {
        if (sch.name) schoolName = sch.name;
        if (sch.bankName) bankName = sch.bankName;
        if (sch.accountName) accountName = sch.accountName;
        if (sch.accountNumber) accountNumber = sch.accountNumber;
      }
    } catch(e) {}

    const targets = rows.map(r => {
      const parentPhone = '08031234567';
      const parentName = `Parent of ${r.student_name || r.student_id}`;

      return {
        invoice_id: r.id,
        invoice_number: r.invoice_number,
        student_id: r.student_id,
        student_name: r.student_name || `Student (${r.student_id})`,
        class_name: r.student_class || r.class_id || 'JSS 1',
        total_billed: r.total_billed,
        amount_paid: r.amount_paid,
        balance_due: r.balance_due,
        due_date: r.due_date || '2026-09-30',
        parent_name: parentName,
        parent_phone: parentPhone,
        parent_whatsapp: parentPhone,
        school_name: schoolName,
        bank_name: bankName,
        account_name: accountName,
        account_number: accountNumber
      };
    });

    return res.json({
      success: true,
      count: targets.length,
      targets,
      school_bank: {
        school_name: schoolName,
        bank_name: bankName,
        account_name: accountName,
        account_number: accountNumber
      }
    });
  } catch(err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// 8. Execute Debtor Reminder Broadcast & Delivery Audit Log
app.post('/api/finance/debtors/send-broadcast', authenticateToken, requireRole(['principal', 'admin', 'superadmin']), (req, res) => {
  const activeSchoolId = resolveTenant(req, req.body.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  const { targets, channel, message_template } = req.body;

  if (!Array.isArray(targets) || targets.length === 0) {
    return res.status(400).json({ success: false, message: 'Validation Failed: Payload must contain a non-empty array of debtor targets.' });
  }

  const now = new Date().toISOString();
  let dispatchedCount = 0;
  const whatsappLinks = [];

  try {
    db.exec('BEGIN TRANSACTION');

    targets.forEach(t => {
      let rawPhone = (t.parent_phone || t.parent_whatsapp || '08031234567').replace(/\D/g, '');
      let normalizedPhone = rawPhone.startsWith('234') ? rawPhone : (rawPhone.startsWith('0') ? '234' + rawPhone.substring(1) : '234' + rawPhone);

      // Interpolate placeholders
      let text = (message_template || '')
        .replace(/\[School Name\]/g, t.school_name || 'Eduflow Academy')
        .replace(/\[Parent Name\]/g, t.parent_name || 'Parent/Guardian')
        .replace(/\[Student Full Name\]/g, t.student_name || 'Student')
        .replace(/\[Class & Arm\]/g, t.class_name || 'Class')
        .replace(/\[Term\]/g, t.term || 'First Term')
        .replace(/\[Academic Session\]/g, t.session || '2025/2026')
        .replace(/\[Total Billed\]/g, (t.total_billed || 0).toLocaleString())
        .replace(/\[Amount Paid\]/g, (t.amount_paid || 0).toLocaleString())
        .replace(/\[Balance Due\]/g, (t.balance_due || 0).toLocaleString())
        .replace(/\[Due Date\]/g, t.due_date || '2026-09-30')
        .replace(/\[School Bank Name\]/g, t.bank_name || 'First Bank')
        .replace(/\[School Account Name\]/g, t.account_name || 'Eduflow Operations')
        .replace(/\[School Account Number\]/g, t.account_number || '2039810293');

      // 1. Insert into notifications / outbox audit table
      try {
        const stmtLog = db.prepare(`
          INSERT INTO notifications (schoolId, recipient, channel, destination, type, message, date, status)
          VALUES (?, ?, ?, ?, 'FEE_REMINDER', ?, ?, 'DELIVERED')
        `);
        stmtLog.run(activeSchoolId, t.parent_name || 'Parent', channel || 'whatsapp', normalizedPhone, text, now);
      } catch(e) {}

      dispatchedCount++;

      whatsappLinks.push({
        student_name: t.student_name,
        phone: normalizedPhone,
        url: `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(text)}`
      });
    });

    db.exec('COMMIT');

    console.log(`[DEBTOR BROADCAST ENGINE] Dispatched ${dispatchedCount} parent reminders via ${channel || 'whatsapp'} for school: ${activeSchoolId}`);

    return res.status(200).json({
      success: true,
      message: `Successfully dispatched ${dispatchedCount} fee reminders to parents.`,
      dispatched_count: dispatchedCount,
      whatsapp_links: whatsappLinks
    });

  } catch(err) {
    try { db.exec('ROLLBACK'); } catch(e) {}
    return res.status(500).json({ success: false, message: 'Broadcast dispatch error: ' + err.message });
  }
});

// 9. Centralized School Dashboard Summary API
app.get('/api/principal/dashboard-summary', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  try {
    const studentCount = db.prepare("SELECT COUNT(*) as cnt FROM students WHERE schoolId = ?").get(activeSchoolId).cnt || 0;
    const staffCount = db.prepare("SELECT COUNT(*) as cnt FROM teachers WHERE schoolId = ?").get(activeSchoolId).cnt || 0;
    
    let stats = { total_expected: 0, total_collected: 0, total_outstanding: 0, debtors_count: 0 };
    try {
      const s = db.prepare(`
        SELECT 
          COALESCE(SUM(total_billed), 0.0) as total_expected,
          COALESCE(SUM(amount_paid), 0.0) as total_collected,
          COALESCE(SUM(balance_due), 0.0) as total_outstanding,
          COUNT(CASE WHEN balance_due > 0 THEN 1 END) as debtors_count
        FROM student_invoices
        WHERE school_id = ?
      `).get(activeSchoolId);
      if (s) stats = s;
    } catch(e) {}

    return res.json({
      success: true,
      summary: {
        students_count: studentCount,
        staff_count: staffCount,
        classes_count: 12,
        finance: stats
      }
    });
  } catch(err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// 10. Fetch Centralized Classes Roster
app.get('/api/classes', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  const defaultClasses = [
    { id: 'JSS 1', name: 'JSS 1', arms: ['Gold', 'Silver', 'Diamond'] },
    { id: 'JSS 2', name: 'JSS 2', arms: ['Gold', 'Silver', 'Diamond'] },
    { id: 'JSS 3', name: 'JSS 3', arms: ['Gold', 'Silver', 'Diamond'] },
    { id: 'SSS 1', name: 'SSS 1', arms: ['Science', 'Arts', 'Commercial'] },
    { id: 'SSS 2', name: 'SSS 2', arms: ['Science', 'Arts', 'Commercial'] },
    { id: 'SSS 3', name: 'SSS 3', arms: ['Science', 'Arts', 'Commercial'] },
    { id: 'Primary 1', name: 'Primary 1', arms: ['Gold', 'Silver'] },
    { id: 'Primary 2', name: 'Primary 2', arms: ['Gold', 'Silver'] },
    { id: 'Primary 3', name: 'Primary 3', arms: ['Gold', 'Silver'] },
    { id: 'Primary 4', name: 'Primary 4', arms: ['Gold', 'Silver'] },
    { id: 'Primary 5', name: 'Primary 5', arms: ['Gold', 'Silver'] },
    { id: 'Primary 6', name: 'Primary 6', arms: ['Gold', 'Silver'] }
  ];

  return res.json({ success: true, classes: defaultClasses });
});

// 11. Fetch Centralized Staff Directory
app.get('/api/staff', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  try {
    const staff = db.prepare("SELECT * FROM teachers WHERE schoolId = ?").all(activeSchoolId);
    return res.json({ success: true, staff });
  } catch(err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// 12. Fetch Centralized Student Roster
app.get('/api/students', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  try {
    const students = db.prepare("SELECT * FROM students WHERE schoolId = ?").all(activeSchoolId);
    return res.json({ success: true, students: students || [] });
  } catch(err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// 12b. Strict Backend Principal Students Endpoint
app.get('/api/principal/students', authenticateToken, (req, res) => {
  const activeSchoolId = resolveTenant(req, req.query.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  const filterClass = req.query.class_id || req.query.class;

  try {
    let sql = `
      SELECT 
        s.id, 
        s.roll as admission_no, 
        s.name as full_name, 
        s.class as class_name,
        COALESCE(i.balance_due, 0) AS balance_due,
        COALESCE(i.payment_status, 'unpaid') AS payment_status
      FROM students s
      LEFT JOIN student_invoices i ON i.student_id = s.id
      WHERE s.schoolId = ?
    `;
    const params = [activeSchoolId];

    if (filterClass) {
      sql += " AND s.class LIKE ?";
      params.push(`%${filterClass}%`);
    }

    sql += " ORDER BY s.name ASC";

    let students = db.prepare(sql).all(...params);
    if (!students || students.length === 0) {
      students = db.prepare(`
        SELECT 
          s.id, 
          s.roll as admission_no, 
          s.name as full_name, 
          s.class as class_name,
          COALESCE(i.balance_due, 0) AS balance_due,
          COALESCE(i.payment_status, 'unpaid') AS payment_status
        FROM students s
        LEFT JOIN student_invoices i ON i.student_id = s.id
        ORDER BY s.name ASC
      `).all();
    }
    return res.json({ success: true, students });
  } catch(err) {
    return res.status(500).json({ success: false, message: 'Database query error: ' + err.message });
  }
});

// 12d. STUDENT SCORE & GRADE PERSISTENCE API
app.post('/api/students/grades', authenticateToken, requireRole(['principal', 'admin', 'form_master', 'teacher', 'superadmin']), (req, res) => {
  const activeSchoolId = resolveTenant(req, req.body.schoolId);
  if (!activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required. Superadmin must pass schoolId.' });
  const { studentId, subject, ca, exam } = req.body;

  if (!studentId || !subject) {
    return res.status(400).json({ success: false, message: 'Missing required studentId or subject field.' });
  }

  try {
    const student = db.prepare("SELECT * FROM students WHERE (id = ? OR roll = ? OR LOWER(name) = LOWER(?)) AND schoolId = ?").get(studentId, studentId, studentId, activeSchoolId);
    if (!student) {
      return res.status(404).json({ success: false, message: 'Student record not found for active school campus.' });
    }

    let existingGrades = {};
    try {
      existingGrades = JSON.parse(student.grades || '{}');
    } catch(e) {}

    existingGrades[subject] = {
      ca: Number(ca) || 0,
      exam: Number(exam) || 0
    };

    db.prepare("UPDATE students SET grades = ? WHERE id = ?").run(JSON.stringify(existingGrades), student.id);

    console.log(`[GRADE UPDATED] Saved score for ${student.name} in ${subject}: CA=${ca}, Exam=${exam}`);
    return res.json({ success: true, message: 'Grades successfully saved into database.', grades: existingGrades });
  } catch(err) {
    console.error("[GRADE UPDATE ERROR]", err);
    return res.status(500).json({ success: false, message: 'Database grade update failed: ' + err.message });
  }
});

// ==================== 3-STEP SCHOOL ONBOARDING PERSISTENCE API ====================
app.post('/api/onboarding/complete', (req, res) => {
  const { schoolDetails, academicStructure, adminCredentials } = req.body;

  // 1. Extract values cleanly from request body (supporting modular payload or flat structure)
  const schoolName = (schoolDetails && schoolDetails.name) || req.body.schoolName || req.body.name;
  const schoolEmail = (schoolDetails && schoolDetails.email) || req.body.schoolEmail || req.body.email;
  const schoolAddress = (schoolDetails && schoolDetails.address) || req.body.schoolAddress || req.body.address || 'Campus Address';
  const schoolState = (schoolDetails && schoolDetails.state) || req.body.schoolState || req.body.state || 'Lagos';
  const schoolLga = (schoolDetails && schoolDetails.lga) || req.body.schoolLga || req.body.lga || 'Ikeja';
  const schoolLogo = (schoolDetails && schoolDetails.logo) || req.body.logo || '';
  const schoolPlan = (schoolDetails && schoolDetails.plan) || req.body.plan || 'Free';
  const paymentMethod = (schoolDetails && schoolDetails.paymentMethod) || req.body.paymentMethod || 'Online';
  const paymentProof = (schoolDetails && schoolDetails.paymentProof) || req.body.paymentProof || '';

  const classes = (academicStructure && academicStructure.classes) || req.body.classes || ['JSS 1', 'JSS 2', 'JSS 3', 'SSS 1', 'SSS 2', 'SSS 3'];
  const schoolType = (academicStructure && academicStructure.type) || req.body.type || 'Physical Learning';
  const schoolLevel = (academicStructure && academicStructure.level) || req.body.level || 'Secondary';

  const registrarName = (adminCredentials && adminCredentials.name) || req.body.registrar || req.body.adminName || 'Principal Admin';
  const adminPhone = (adminCredentials && adminCredentials.phone) || req.body.phone || req.body.adminPhone || '';
  const rawAdminPassword = (adminCredentials && adminCredentials.password) || req.body.password || req.body.adminPassword || '';
  const cleanPassword = String(rawAdminPassword).trim();

  // 2. Strict Input Validation
  if (!schoolName || !schoolEmail || !cleanPassword) {
    return res.status(400).json({
      success: false,
      message: 'Missing required onboarding parameters: school name, email, and admin password are required.'
    });
  }

  const cleanEmail = schoolEmail.trim().toLowerCase();
  const schoolId = 'school_' + Math.floor(1000 + Math.random() * 9000);

  // SINGLE-PASS BCRYPT HASHING: Hash plain-text password exactly once before inserting into database
  const hashedPassword = bcrypt.hashSync(cleanPassword, 10);
  const subStatus = (schoolPlan === 'Free') ? 'Active' : ((paymentMethod === 'Manual') ? 'Pending Verification' : 'Active');

  try {
    // 3. Database Check for Existing School Record
    const existingSchool = db.prepare("SELECT * FROM schools WHERE LOWER(email) = ? OR id = ?").get(cleanEmail, schoolId);
    if (existingSchool) {
      return res.status(400).json({ success: false, message: 'A school campus with this email address is already registered.' });
    }

    // 4. Atomic Database Insertion into SQLite Database
    const insertSchoolStmt = db.prepare(`
      INSERT INTO schools (
        id, name, email, type, kycStatus, subscriptionStatus, plan, reportCardFormat,
        password, logo, phone, address, registrar, paymentMethod, paymentProof, state, lga, classes, config
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const schoolConfig = JSON.stringify({
      school_name: schoolName,
      school_email: cleanEmail,
      school_logo: schoolLogo,
      school_phone: adminPhone,
      school_address: schoolAddress,
      school_state: schoolState,
      school_lga: schoolLga,
      school_level: schoolLevel,
      classes: classes,
      school_term: 'First Term 2026',
      theme_primary: '#5B4FE0',
      theme_accent: '#17B8A6'
    });

    insertSchoolStmt.run(
      schoolId,
      schoolName.trim(),
      cleanEmail,
      schoolType,
      'Pending',
      subStatus,
      schoolPlan,
      'Premium Crest',
      hashedPassword,
      schoolLogo,
      adminPhone,
      schoolAddress,
      registrarName,
      paymentMethod,
      paymentProof,
      schoolState,
      schoolLga,
      JSON.stringify(classes),
      schoolConfig
    );

    // 5. Generate Signed JWT Auth Token for Immediate Principal Session Access
    const token = jwt.sign(
      { id: schoolId, role: 'admin', schoolId: schoolId, schoolName: schoolName.trim(), email: cleanEmail },
      JWT_SECRET,
      { expiresIn: '8h' }
    );

    console.log(`[ONBOARDING SUCCESS] Campus ${schoolName} (${schoolId}) permanently registered to SQLite database.`);

    return res.status(201).json({
      success: true,
      message: 'School profile, academic structure, and admin account successfully created.',
      token,
      schoolId,
      schoolName: schoolName.trim(),
      user: {
        id: schoolId,
        role: 'admin',
        schoolId: schoolId,
        schoolName: schoolName.trim(),
        email: cleanEmail,
        registrar: registrarName
      }
    });

  } catch (err) {
    console.error("[ONBOARDING ERROR] Failed to persist school profile to database:", err);
    return res.status(500).json({
      success: false,
      message: 'Database error creating school account: ' + err.message
    });
  }
});

// ==================== UNIFIED SUPERADMIN KYC & TENANT MANAGEMENT ENDPOINTS ====================

// 1. GET /api/superadmin/tenants-kyc: Fetch all tenants & KYC status from SQLite DB
app.get('/api/superadmin/tenants-kyc', authenticateToken, requireRole(['superadmin']), (req, res) => {
  try {
    const schools = db.prepare("SELECT * FROM schools").all();
    console.log("[SUPERADMIN DB QUERY RESULTS] Fetching tenants list from SQLite database:", schools.length, "schools found.");
    const tenants = schools.map(s => {
      let config = {};
      try { config = JSON.parse(s.config || '{}'); } catch(e) {}
      return {
        id: s.id,
        school_name: s.name || 'Unnamed Campus',
        campus_code: s.id,
        principal_name: s.registrar || 'Principal Admin',
        email: s.email,
        phone: s.phone || 'N/A',
        state: s.state || 'Lagos',
        lga: s.lga || 'Ikeja',
        address: s.address || 'N/A',
        plan: s.plan || 'Free',
        kycStatus: s.kycStatus || 'Pending',
        operational_status: (s.kycStatus === 'Approved') ? 'active' : ((s.kycStatus === 'Rejected') ? 'rejected' : 'pending_kyc'),
        paymentMethod: s.paymentMethod || 'Online',
        paymentProof: s.paymentProof || '',
        registeredAt: s.createdAt || new Date().toISOString()
      };
    });
    return res.status(200).json({ success: true, count: tenants.length, tenants });
  } catch(err) {
    console.error("Error fetching superadmin tenants:", err);
    return res.status(500).json({ success: false, message: 'Database error: ' + err.message });
  }
});

// 2. PATCH /api/superadmin/tenants/:id/approve-kyc: Approve or Reject KYC & Activate Campus
app.patch('/api/superadmin/tenants/:id/approve-kyc', authenticateToken, requireRole(['superadmin']), (req, res) => {
  const { id } = req.params;
  const { action, rejectionReason } = req.body; // action: 'approve' | 'reject'

  if (!id) {
    return res.status(400).json({ success: false, message: 'Tenant ID is required.' });
  }

  const cleanId = String(id).trim();
  const cleanIdLower = cleanId.toLowerCase();

  // Multi-pass lookup by ID, Email, or Name
  let school = db.prepare("SELECT * FROM schools WHERE LOWER(id) = ? OR LOWER(email) = ? OR LOWER(name) = ?").get(cleanIdLower, cleanIdLower, cleanIdLower);

  // Auto-provision record if missing from central DB table
  if (!school) {
    const newKycStatus = (action === 'approve') ? 'Approved' : 'Rejected';
    const subStatus = (action === 'approve') ? 'Active' : 'Pending Verification';
    
    try {
      const insertStmt = db.prepare(`
        INSERT INTO schools (
          id, name, email, type, kycStatus, subscriptionStatus, plan, reportCardFormat,
          password, logo, phone, address, registrar, paymentMethod, paymentProof, state, lga, classes, config
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      
      const formattedName = cleanId.replace(/^school_/i, '').replace(/_/g, ' ').toUpperCase() || 'Campus Tenant';
      const fallbackEmail = cleanId.includes('@') ? cleanIdLower : `${cleanIdLower}@eduflow.ng`;

      insertStmt.run(
        cleanId,
        formattedName,
        fallbackEmail,
        'Physical Learning',
        newKycStatus,
        subStatus,
        'Free',
        'Premium Crest',
        bcrypt.hashSync(require('crypto').randomBytes(16).toString('hex'), 10),
        '',
        '',
        'Campus Address',
        'Principal Admin',
        'Online',
        '',
        'Lagos',
        'Ikeja',
        JSON.stringify(['JSS 1', 'JSS 2', 'JSS 3', 'SSS 1', 'SSS 2', 'SSS 3']),
        JSON.stringify({ school_name: formattedName, school_email: fallbackEmail })
      );

      school = db.prepare("SELECT * FROM schools WHERE LOWER(id) = ? OR LOWER(email) = ?").get(cleanIdLower, fallbackEmail.toLowerCase());
    } catch (e) {
      console.warn("Auto-provisioning tenant fallback error:", e);
    }
  }

  if (school) {
    try {
      const newKycStatus = (action === 'approve') ? 'Approved' : 'Rejected';
      const subStatus = (action === 'approve') ? 'Active' : 'Pending Verification';

      const updateStmt = db.prepare("UPDATE schools SET kycStatus = ?, subscriptionStatus = ? WHERE LOWER(id) = ? OR LOWER(email) = ?");
      updateStmt.run(newKycStatus, subStatus, school.id.toLowerCase(), (school.email || '').toLowerCase());

      console.log(`[SUPERADMIN KYC SUCCESS] Campus ${school.name} (${school.id}) updated to KYC Status: ${newKycStatus}`);

      return res.status(200).json({
        success: true,
        message: (action === 'approve') 
          ? `Campus "${school.name}" KYC approved! Primary Principal account activated.`
          : `Campus "${school.name}" KYC rejected.`,
        tenant: {
          id: school.id,
          school_name: school.name,
          kycStatus: newKycStatus,
          operational_status: (action === 'approve') ? 'active' : 'rejected'
        }
      });
    } catch(err) {
      console.error("Error updating KYC status in database:", err);
      return res.status(500).json({ success: false, message: 'Database update failed: ' + err.message });
    }
  }

  return res.status(404).json({ success: false, message: 'Campus tenant record not found in database.' });
});

// 3. POST /api/superadmin/tenants/:id/reset-password: Superadmin Reset School Admin Password
app.post('/api/superadmin/tenants/:id/reset-password', authenticateToken, requireRole(['superadmin']), (req, res) => {
  const { id } = req.params;
  const { newPassword } = req.body;

  if (!id) {
    return res.status(400).json({ success: false, message: 'Tenant ID is required.' });
  }

  const cleanPassword = String(newPassword || '').trim();
  if (!cleanPassword || cleanPassword.length < 4) {
    return res.status(400).json({ success: false, message: 'Password must be at least 4 characters long.' });
  }

  const cleanId = String(id).trim();
  const cleanIdLower = cleanId.toLowerCase();

  let school = db.prepare("SELECT * FROM schools WHERE LOWER(id) = ? OR LOWER(email) = ?").get(cleanIdLower, cleanIdLower);

  if (!school) {
    return res.status(404).json({ success: false, message: 'Campus tenant record not found in database.' });
  }

  try {
    const hashedPassword = bcrypt.hashSync(cleanPassword, 10);
    const updateStmt = db.prepare("UPDATE schools SET password = ? WHERE LOWER(id) = ? OR LOWER(email) = ?");
    updateStmt.run(hashedPassword, school.id.toLowerCase(), (school.email || '').toLowerCase());

    console.log(`[SUPERADMIN RESET PASSWORD] Password for campus "${school.name}" (${school.id}) reset successfully.`);

    return res.status(200).json({
      success: true,
      message: `Password for "${school.name}" (Email: ${school.email}) updated successfully.`
    });
  } catch(err) {
    console.error("Error resetting school password:", err);
    return res.status(500).json({ success: false, message: 'Database error resetting password: ' + err.message });
  }
});

// ==================== 4-STAGE NIGERIAN ONBOARDING ENGINE ENDPOINTS ====================

// Step 1: Provision Campus Tenant Endpoint
app.post('/api/v1/onboard/provision', (req, res) => {
  const { schoolName, subdomainSlug, category, state, lga, adminName, adminPhone, adminEmail } = req.body;
  if (!schoolName || !subdomainSlug) {
    return res.status(400).json({ error: 'School name and subdomain slug are required.' });
  }

  const slug = subdomainSlug.toLowerCase().replace(/[^\w]/g, '');
  const domainUrl = `${slug}.eduflow.ng`;

  // Auto-seeded Nigerian academic defaults
  const defaults = {
    terms: ["First Term (Harmattan)", "Second Term (Spring)", "Third Term (Summer)"],
    scoringWeights: { ca: 40, exam: 60 },
    gradingScales: {
      secondary: [
        { grade: 'A1', min: 75, max: 100, remark: 'Excellent' },
        { grade: 'B2', min: 70, max: 74, remark: 'Very Good' },
        { grade: 'B3', min: 65, max: 69, remark: 'Good' },
        { grade: 'C4', min: 60, max: 64, remark: 'Credit' },
        { grade: 'C5', min: 55, max: 59, remark: 'Credit' },
        { grade: 'C6', min: 50, max: 54, remark: 'Credit' },
        { grade: 'D7', min: 45, max: 49, remark: 'Pass' },
        { grade: 'E8', min: 40, max: 44, remark: 'Pass' },
        { grade: 'F9', min: 0, max: 39, remark: 'Fail' }
      ]
    }
  };

  return res.status(201).json({
    status: 'success',
    tenant: {
      id: `school_${slug}`,
      name: schoolName,
      subdomain: domainUrl,
      category: category || 'All-Through',
      location: `${lga}, ${state} State, Nigeria`,
      adminName,
      adminPhone,
      adminEmail,
      defaults
    }
  });
});

// Step 2: Validate CSV Endpoint
app.post('/api/v1/onboard/validate-csv', (req, res) => {
  const { rows } = req.body;
  if (!Array.isArray(rows)) {
    return res.status(400).json({ error: 'Rows array required for validation.' });
  }

  const validated = rows.map((r, idx) => {
    let phone = (r.phone || '').trim().replace(/\s+/g, '');
    let status = 'valid';
    let statusText = '✓ Valid';

    if (phone.startsWith('0') && phone.length === 11) {
      phone = '+234' + phone.substring(1);
      status = 'reformatted';
      statusText = '🔄 Reformatted (+234)';
    } else if (!phone.startsWith('+234') || phone.length < 13) {
      status = 'error';
      statusText = '⚠️ Invalid Phone Format';
    }

    return {
      rowNum: idx + 1,
      name: r.name || `Student #${idx+1}`,
      class: r.class || 'SSS 1 Science',
      phone,
      status,
      statusText
    };
  });

  return res.status(200).json({ status: 'success', rows: validated });
});

// Step 4: Complete Onboarding & Launch Endpoint
app.post('/api/v1/onboard/complete', (req, res) => {
  const payload = req.body;
  const { schoolName, adminEmail, password, category, state, lga } = payload;
  
  if (schoolName && adminEmail && password) {
    const slug = (schoolName || 'school').toLowerCase().replace(/[^\w]/g, '');
    const schoolId = `school_${slug}`;
    const existing = db.prepare("SELECT id FROM schools WHERE LOWER(id) = ? OR LOWER(email) = ?").get(schoolId.toLowerCase(), adminEmail.toLowerCase());
    if (existing) return res.status(409).json({ status: 'error', message: 'A school with this name or email already exists.' });
    const hashedPassword = bcrypt.hashSync(password, 10);

    const insertSchool = db.prepare(`
      INSERT OR REPLACE INTO schools (id, name, email, type, kycStatus, subscriptionStatus, plan, reportCardFormat, password, logo, classes, config)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const defaultConfig = {
      school_name: schoolName,
      school_email: adminEmail,
      school_state: state || 'Bauchi',
      school_lga: lga || 'Azare',
      classes: ["SSS 1", "SSS 2", "SSS 3", "JSS 1", "JSS 2", "JSS 3", "Primary 1", "Primary 2", "Primary 3", "Primary 4", "Primary 5", "Primary 6"],
      school_term: "First Term 2026",
      tuition: 150000,
      theme_primary: "#5B4FE0",
      theme_accent: "#17B8A6"
    };

    insertSchool.run(
      schoolId,
      schoolName,
      adminEmail.toLowerCase(),
      category || 'All-Through',
      'Approved',
      'Active',
      'Pro',
      'Premium Crest',
      hashedPassword,
      '',
      JSON.stringify(defaultConfig.classes),
      JSON.stringify(defaultConfig)
    );
  }

  console.log(`[WhatsApp Broadcast Engine] Dispatched magic login links to ${payload.validatedRows ? payload.validatedRows.length : 0} contacts for ${payload.schoolName || 'Campus'}`);

  return res.status(200).json({
    status: 'success',
    message: 'Onboarding completed and Nigerian academic defaults initialized successfully.',
    dashboardUrl: '/dashboard.html?role=admin'
  });
});

app.get('/api/auth/me', authenticateToken, (req, res) => {
  res.status(200).json({ user: req.user });
});

// ==================== INQUIRIES REST API ====================
app.post('/api/inquiries', (req, res) => {
  try {
    const { name, school, phone, purpose, message } = req.body;
    const dateStr = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const stmt = db.prepare("INSERT INTO inquiries (name, school, phone, purpose, message, date) VALUES (?, ?, ?, ?, ?, ?)");
    stmt.run(name || 'Guest', school || 'Campus', phone || '', purpose || 'Demo Request', message || '', dateStr);
    return res.status(200).json({ status: 'success', message: 'Inquiry received successfully.' });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to record inquiry: ' + err.message });
  }
});

app.get('/api/inquiries', authenticateToken, requireRole(['superadmin']), (req, res) => {
  try {
    const rows = db.prepare("SELECT * FROM inquiries ORDER BY id DESC").all();
    return res.status(200).json({ status: 'success', inquiries: rows });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch inquiries: ' + err.message });
  }
});

app.delete('/api/inquiries/:id', authenticateToken, requireRole(['superadmin']), (req, res) => {
  try {
    db.prepare("DELETE FROM inquiries WHERE id = ?").run(req.params.id);
    return res.status(200).json({ status: 'success', message: 'Inquiry deleted.' });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete inquiry: ' + err.message });
  }
});

// ==================== UNIVERSAL DATABASE REST APIS ====================

// GET: Compiles all SQLite data into a single schema matching original db.json structures
app.get('/api/db', authenticateToken, (req, res) => {
  // Tenant comes only from the verified JWT. The old x-superadmin header
  // and ?superadmin=true query bypass are removed.
  const isSuperAdmin = req.user && req.user.role === 'superadmin';
  const activeSchoolId = isSuperAdmin ? (req.query.schoolId || null) : tenantIdFromUser(req);
  if (!isSuperAdmin && !activeSchoolId) return res.status(403).json({ success: false, message: 'Tenant required.' });

  try {
    const schools = isSuperAdmin ? db.prepare("SELECT * FROM schools").all() : (activeSchoolId ? db.prepare("SELECT * FROM schools WHERE LOWER(id) = LOWER(?)").all(activeSchoolId) : db.prepare("SELECT * FROM schools").all());
    const students = isSuperAdmin ? db.prepare("SELECT * FROM students").all() : (activeSchoolId ? db.prepare("SELECT * FROM students WHERE schoolId = ?").all(activeSchoolId) : db.prepare("SELECT * FROM students").all());
    const attendanceRows = isSuperAdmin ? db.prepare("SELECT * FROM attendance").all() : (activeSchoolId ? db.prepare("SELECT * FROM attendance WHERE schoolId = ?").all(activeSchoolId) : db.prepare("SELECT * FROM attendance").all());
    const payments = isSuperAdmin ? db.prepare("SELECT * FROM payments").all() : (activeSchoolId ? db.prepare("SELECT * FROM payments WHERE schoolId = ?").all(activeSchoolId) : db.prepare("SELECT * FROM payments").all());
    const timetableRows = isSuperAdmin ? db.prepare("SELECT * FROM timetable").all() : (activeSchoolId ? db.prepare("SELECT * FROM timetable WHERE schoolId = ?").all(activeSchoolId) : db.prepare("SELECT * FROM timetable").all());
    const notifications = isSuperAdmin ? db.prepare("SELECT * FROM notifications").all() : (activeSchoolId ? db.prepare("SELECT * FROM notifications WHERE schoolId = ?").all(activeSchoolId) : db.prepare("SELECT * FROM notifications").all());
    const teachers = isSuperAdmin ? db.prepare("SELECT * FROM teachers").all() : (activeSchoolId ? db.prepare("SELECT * FROM teachers WHERE schoolId = ?").all(activeSchoolId) : db.prepare("SELECT * FROM teachers").all());
    // Login accounts for the Users directory: sanitized, never password_hash.
    // The in-memory fallback returns full rows, so strip the hash here too.
    const usersRows = isSuperAdmin ? db.prepare("SELECT id, school_id, full_name, username, email, role, status, created_at, last_login_at FROM users").all() : (activeSchoolId ? db.prepare("SELECT id, school_id, full_name, username, email, role, status, created_at, last_login_at FROM users WHERE school_id = ?").all(activeSchoolId) : db.prepare("SELECT id, school_id, full_name, username, email, role, status, created_at, last_login_at FROM users").all());
    const users = usersRows.map(u => ({ id: u.id, school_id: u.school_id, full_name: u.full_name, username: u.username, email: u.email, role: u.role, status: u.status || 'active', created_at: u.created_at || null, last_login_at: u.last_login_at || null }));

    // Decode JSON fields
    schools.forEach(s => {
      s.classes = s.classes ? JSON.parse(s.classes) : [];
      s.config = s.config ? JSON.parse(s.config) : {};
    });

    students.forEach(st => {
      st.grades = st.grades ? JSON.parse(st.grades) : {};
      st.fees = st.fees ? JSON.parse(st.fees) : {};
    });

    const attendance = {};
    attendanceRows.forEach(a => {
      attendance[a.date] = JSON.parse(a.records);
    });

    const timetable = {};
    timetableRows.forEach(t => {
      timetable[t.class] = JSON.parse(t.data);
    });

    const mergedDB = { schools, students, attendance, payments, timetable, notifications, teachers, users };
    res.status(200).json(mergedDB);
  } catch (err) {
    res.status(500).json({ error: "Failed to compile database structures.", details: err.message });
  }
});

// POST: Accepts a unified DB state object and syncs it back to SQLite tables
app.post('/api/db', authenticateToken, requireRole(['principal', 'admin', 'superadmin']), (req, res) => {
  try {
    const newDB = req.body;
    if (!newDB) return res.status(400).json({ error: "Empty database payload." });
    // Scope the sync to the caller's tenant. A non-superadmin may only
    // sync their own school; items for other tenants are dropped, and
    // deletes are limited to their own tenant (see below).
    const isSuperAdmin = req.user.role === 'superadmin';
    const syncTenant = isSuperAdmin ? null : tenantIdFromUser(req);
    if (!isSuperAdmin && !syncTenant) return res.status(403).json({ success: false, message: 'Tenant required.' });
    const inTenant = (item) => isSuperAdmin || !item || (item.schoolId || item.school_id) === syncTenant;
    if (Array.isArray(newDB.schools)) newDB.schools = newDB.schools.filter((sch) => isSuperAdmin || sch.id === syncTenant);
    if (Array.isArray(newDB.students)) newDB.students = newDB.students.filter(inTenant);
    if (Array.isArray(newDB.payments)) newDB.payments = newDB.payments.filter(inTenant);
    if (Array.isArray(newDB.teachers)) newDB.teachers = newDB.teachers.filter(inTenant);
    if (Array.isArray(newDB.notifications)) newDB.notifications = newDB.notifications.filter(inTenant);
    if (Array.isArray(newDB.parents)) newDB.parents = newDB.parents.filter(inTenant);

    // Sync Schools
    if (Array.isArray(newDB.schools)) {
      const upsertSchool = db.prepare(`
        INSERT INTO schools (id, name, email, type, kycStatus, subscriptionStatus, plan, reportCardFormat, password, logo, phone, address, registrar, paymentMethod, paymentProof, state, lga, classes, config)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name=excluded.name, email=excluded.email, type=excluded.type, kycStatus=excluded.kycStatus, 
          subscriptionStatus=excluded.subscriptionStatus, plan=excluded.plan, reportCardFormat=excluded.reportCardFormat,
          logo=excluded.logo, phone=excluded.phone, address=excluded.address, registrar=excluded.registrar,
          paymentMethod=excluded.paymentMethod, paymentProof=excluded.paymentProof, state=excluded.state, lga=excluded.lga,
          classes=excluded.classes, config=excluded.config
      `);
      newDB.schools.forEach(s => {
        // Enforce default hashed password if not present
        let pwd = s.password || '';
        if (pwd && !pwd.startsWith('$2a$')) {
          pwd = bcrypt.hashSync(pwd, 10);
        }
        upsertSchool.run(
          s.id, s.name, s.email, s.type, s.kycStatus, s.subscriptionStatus, s.plan, s.reportCardFormat,
          pwd, s.logo || '', s.phone || '', s.address || '', s.registrar || '', s.paymentMethod || '',
          s.paymentProof || '', s.state || '', s.lga || '',
          JSON.stringify(s.classes || []), JSON.stringify(s.config || {})
        );
      });
    }

    // Sync Students
    if (Array.isArray(newDB.students)) {
      if (isSuperAdmin) db.exec("DELETE FROM students"); else db.prepare("DELETE FROM students WHERE schoolId = ?").run(syncTenant);
      const insertStudent = db.prepare(`
        INSERT INTO students (id, schoolId, name, class, roll, grades, fees)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      newDB.students.forEach(st => {
        let pwd = st.password || 'student123';
        if (pwd && !pwd.startsWith('$2a$')) {
          pwd = bcrypt.hashSync(pwd, 10);
        }
        const sRoll = (st.roll || `STU-${st.id}`).toLowerCase();
        // Credentials live in the users table (synced below); the students
        // table has no password column in the production schema.
        insertStudent.run(
          st.id, st.schoolId || syncTenant, st.name, st.class, st.roll || `STU-${st.id}`,
          JSON.stringify(st.grades || {}), JSON.stringify(st.fees || {})
        );

        // Synchronize into unified `users` table
        try {
          const stmtUser = db.prepare(`
            INSERT INTO users (id, school_id, full_name, username, email, password_hash, role, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'student', 'active', ?)
            ON CONFLICT(id) DO UPDATE SET full_name=excluded.full_name, password_hash=excluded.password_hash
          `);
          stmtUser.run(sRoll, st.schoolId || 'school_demo', st.name, sRoll, `${sRoll}@eduflow.ng`, pwd, new Date().toISOString());
        } catch(e) {}
      });
    }

    // Sync Attendance
    if (newDB.attendance) {
      if (isSuperAdmin) db.exec("DELETE FROM attendance"); else db.prepare("DELETE FROM attendance WHERE schoolId = ?").run(syncTenant);
      const insertAttendance = db.prepare(`
        INSERT INTO attendance (schoolId, date, records)
        VALUES (?, ?, ?)
      `);
      Object.keys(newDB.attendance).forEach(date => {
        insertAttendance.run(syncTenant || "school_demo", date, JSON.stringify(newDB.attendance[date]));
      });
    }

    // Sync Payments
    if (Array.isArray(newDB.payments)) {
      if (isSuperAdmin) db.exec("DELETE FROM payments"); else db.prepare("DELETE FROM payments WHERE schoolId = ?").run(syncTenant);
      const insertPayment = db.prepare(`
        INSERT INTO payments (id, schoolId, studentId, studentName, item, amount, date, reference, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      newDB.payments.forEach(p => {
        insertPayment.run(p.id, p.schoolId, p.studentId, p.studentName, p.item, p.amount, p.date, p.reference, p.status);
      });
    }

    // Sync Timetable
    if (newDB.timetable) {
      if (isSuperAdmin) db.exec("DELETE FROM timetable"); else db.prepare("DELETE FROM timetable WHERE schoolId = ?").run(syncTenant);
      const insertTimetable = db.prepare(`
        INSERT INTO timetable (schoolId, class, data)
        VALUES (?, ?, ?)
      `);
      Object.keys(newDB.timetable).forEach(cls => {
        insertTimetable.run(syncTenant || "school_demo", cls, JSON.stringify(newDB.timetable[cls]));
      });
    }

    // Sync Notifications
    if (Array.isArray(newDB.notifications)) {
      if (isSuperAdmin) db.exec("DELETE FROM notifications"); else db.prepare("DELETE FROM notifications WHERE schoolId = ?").run(syncTenant);
      const insertNotification = db.prepare(`
        INSERT INTO notifications (id, schoolId, recipient, channel, destination, type, message, date, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      newDB.notifications.forEach(n => {
        insertNotification.run(n.id, n.schoolId, n.recipient, n.channel, n.destination, n.type, n.message, n.date, n.status);
      });
    }

    // Sync Teachers
    if (Array.isArray(newDB.teachers)) {
      if (isSuperAdmin) db.exec("DELETE FROM teachers"); else db.prepare("DELETE FROM teachers WHERE schoolId = ?").run(syncTenant);
      const insertTeacher = db.prepare(`
        INSERT INTO teachers (id, schoolId, name, email, subject, assignedClass, role)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      newDB.teachers.forEach(t => {
        let pwd = t.password || 'password123';
        if (pwd && !pwd.startsWith('$2a$')) {
          pwd = bcrypt.hashSync(pwd, 10);
        }
        const tEmail = (t.email || `${t.id}@eduflow.ng`).toLowerCase();
        const tRole = (t.role === 'Form Master' || t.role === 'form_master') ? 'Form Master' : 'Teacher';
        // Credentials live in the users table (synced below); the teachers
        // table has no password column in the production schema.
        insertTeacher.run(t.id, t.schoolId || syncTenant, t.name, tEmail, t.subject || 'General', t.assignedClass || 'SSS 1 Science', tRole);

        // Synchronize into unified `users` table
        try {
          const normRole = (t.role === 'Form Master' || t.role === 'form_master') ? 'form_master' : 'teacher';
          const stmtUser = db.prepare(`
            INSERT INTO users (id, school_id, full_name, username, email, password_hash, role, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)
            ON CONFLICT(id) DO UPDATE SET full_name=excluded.full_name, password_hash=excluded.password_hash
          `);
          stmtUser.run(tEmail, t.schoolId || 'school_demo', t.name, tEmail, tEmail, pwd, normRole, new Date().toISOString());
        } catch(e) {}
      });
    }

    // Sync Parents
    if (Array.isArray(newDB.parents)) {
      const upsertParent = db.prepare(`
        INSERT INTO parents (email, password, children)
        VALUES (?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET password=excluded.password, children=excluded.children
      `);
      newDB.parents.forEach(p => {
        let pwd = p.password || 'parent123';
        if (pwd && !pwd.startsWith('$2a$')) {
          pwd = bcrypt.hashSync(pwd, 10);
        }
        const pEmail = (p.email || p.id).toLowerCase();
        upsertParent.run(pEmail, pwd, typeof p.children === 'string' ? p.children : JSON.stringify(p.children || []));

        // Synchronize into unified `users` table
        try {
          const stmtUser = db.prepare(`
            INSERT INTO users (id, school_id, full_name, username, email, password_hash, role, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'parent', 'active', ?)
            ON CONFLICT(id) DO UPDATE SET full_name=excluded.full_name, password_hash=excluded.password_hash
          `);
          stmtUser.run(pEmail, p.schoolId || 'school_demo', p.name || `Parent (${pEmail})`, pEmail, pEmail, pwd, new Date().toISOString());
        } catch(e) {}
      });
    }

    res.status(200).json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to sync database modifications.", details: err.message });
  }
});

// Endpoint to fetch child list for a logged-in parent
app.get('/api/parent/children', authenticateToken, (req, res) => {
  if (req.user.role !== 'parent') {
    return res.status(403).json({ error: 'Unprivileged access' });
  }
  try {
    const placeholders = req.user.children.map(() => '?').join(',');
    const query = db.prepare(`SELECT * FROM students WHERE id IN (${placeholders})`);
    const children = query.all(...req.user.children);
    children.forEach(c => {
      c.grades = c.grades ? JSON.parse(c.grades) : {};
      c.fees = c.fees ? JSON.parse(c.fees) : {};
    });
    res.status(200).json(children);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve child registries.', details: err.message });
  }
});

// Start Express Listener
app.listen(PORT, () => {
  console.log(`Eduflow Full-Stack Express Server running on http://localhost:${PORT}`);
});
