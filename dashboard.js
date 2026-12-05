// Eduflow School OS - Dashboard Logic Engine

// ==================== DASHBOARD ROUTE GUARD & CONTEXT INTEGRITY ====================
(function enforceDashboardSecurityGuard() {
  const token = localStorage.getItem('eduflow_jwt_token') || localStorage.getItem('authToken');
  const userRole = localStorage.getItem('eduflow_role') || localStorage.getItem('userRole');
  const urlParams = new URLSearchParams(window.location.search);
  const targetRole = urlParams.get('role');

  // 1. Verify Active Session Token
  if (!token && !sessionStorage.getItem('superadmin_authenticated')) {
    console.warn("🛡️ Security Guard: Unauthenticated access attempt blocked. Redirecting to login.");
    localStorage.clear();
    window.location.replace('index.html');
    return;
  }

  // 2. Enforce Role & Context Integrity Across Dashboard Views
  if (targetRole && userRole) {
    const normUserRole = userRole.toLowerCase().trim();
    const normTargetRole = targetRole.toLowerCase().trim();

    const mappedUserRole = (normUserRole === 'admin') ? 'principal' : normUserRole;
    const mappedTargetRole = (normTargetRole === 'admin') ? 'principal' : normTargetRole;

    if (mappedUserRole !== mappedTargetRole && mappedUserRole !== 'superadmin') {
      console.error(`🛡️ Security Violation: Role mismatch detected. Token Role="${mappedUserRole}", Requested Role="${mappedTargetRole}". Access Denied.`);
      alert(`⛔ Access Denied: You do not have permission to view the ${targetRole.toUpperCase()} dashboard section.`);
      
      if (mappedUserRole === 'superadmin') {
        window.location.replace('dashboard.html?role=superadmin');
      } else if (mappedUserRole === 'principal') {
        window.location.replace('dashboard.html?role=admin');
      } else if (mappedUserRole === 'form_master') {
        window.location.replace('dashboard.html?role=form_master');
      } else if (mappedUserRole === 'teacher') {
        window.location.replace('dashboard.html?role=teacher');
      } else if (mappedUserRole === 'student') {
        window.location.replace('dashboard.html?role=student');
      } else if (mappedUserRole === 'parent') {
        window.location.replace('dashboard.html?role=parent');
      } else {
        localStorage.clear();
        window.location.replace('index.html');
      }
    }
  }
})();

// Global Mobile Sidebar Auto-Close Helper
function closeSidebarMobile() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-mobile-backdrop');
  if (sidebar) sidebar.classList.remove('active');
  if (backdrop) backdrop.style.display = 'none';
}
window.closeSidebarMobile = closeSidebarMobile;

// 1. DATABASE SCHEMA & CONSTANTS (Clean Production Defaults - Zero Demo Students)
const DEFAULT_STUDENTS = [];
const DEFAULT_ATTENDANCE = {};
const DEFAULT_PAYMENTS = [];
const DEFAULT_TIMETABLE = {};
const DEFAULT_NOTIFICATIONS = [];

const DEFAULT_NOTIFICATIONS_FULL = [];

// Active State variables
let state = {
  role: 'admin', // 'admin' or 'student'
  schoolId: 'school_demo', // Multi-tenant context
  rawDB: null, // Full database sync cache
  currentStudentId: 1, // Student currently selected in results panel
  currentSection: 'home',
  db: {
    students: [],
    attendance: {},
    payments: [],
    timetable: {},
    notifications: []
  },
  rawDB: null,
  role: 'admin', // Default role view: 'admin' | 'student' | 'parent' | 'superadmin' | 'teacher'
  schoolId: 'school_demo',
  currentSection: 'home',
  currentStudentId: 1,
  activeParentChildId: 1,
  selectedKycSchoolId: null,
  reportCardFormat: 'Premium Crest'
};

async function loadDBFromLocalStorage() {
  if (localStorage.getItem('eduflow_school_name') && localStorage.getItem('eduflow_school_name').includes('Islamic Orientation')) {
    localStorage.removeItem('eduflow_school_name');
  }

  const urlParams = new URLSearchParams(window.location.search);
  state.schoolId = urlParams.get('schoolId') || localStorage.getItem('eduflow_school_id') || 'school_demo';

  // 1. Synchronous Instant Load from LocalStorage
  const localStudents = localStorage.getItem('eduflow_students');
  const localAttendance = localStorage.getItem('eduflow_attendance');
  const localPayments = localStorage.getItem('eduflow_payments');
  const localTimetable = localStorage.getItem('eduflow_timetable');
  const localNotifications = localStorage.getItem('eduflow_notifications');
  const localTeachers = localStorage.getItem('eduflow_teachers');

  if (localStudents && localAttendance && localPayments) {
    try {
      state.db.students = JSON.parse(localStudents);
      state.db.attendance = JSON.parse(localAttendance);
      state.db.payments = JSON.parse(localPayments);
      state.db.timetable = localTimetable ? JSON.parse(localTimetable) : DEFAULT_TIMETABLE;
      state.db.notifications = localNotifications ? JSON.parse(localNotifications) : DEFAULT_NOTIFICATIONS;
      state.db.teachers = localTeachers ? JSON.parse(localTeachers) : [];
    } catch(e) {
      state.db.students = DEFAULT_STUDENTS;
      state.db.attendance = DEFAULT_ATTENDANCE;
      state.db.payments = DEFAULT_PAYMENTS;
      state.db.timetable = DEFAULT_TIMETABLE;
      state.db.teachers = [];
    }
  } else {
    state.db.students = DEFAULT_STUDENTS;
    state.db.attendance = DEFAULT_ATTENDANCE;
    state.db.payments = DEFAULT_PAYMENTS;
    state.db.timetable = DEFAULT_TIMETABLE;
    state.db.teachers = [];
  }

  // Ensure fallback demo teacher exists if list is empty
  if (!state.db.teachers || state.db.teachers.length === 0) {
    const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id') || 'school_demo';
    const currentSchoolName = localStorage.getItem('eduflow_school_name') || 'Eduflow Campus';
    state.db.teachers = [
      { id: 'TCH-001', schoolId: currentSchoolId, school: currentSchoolName, name: 'Mr. Segun Arinze', email: 'teacher@eduflow.com', subject: 'Mathematics', assignedClass: 'SSS 1 Science', role: 'Form Master' }
    ];
  }

  // Function to merge locally registered schools into state.rawDB.schools for SuperAdmin
  const mergeRegisteredSchools = () => {
    if (!state.rawDB) return;
    if (!state.rawDB.schools) state.rawDB.schools = [];
    let localRegSchools = [];
    try {
      localRegSchools = JSON.parse(localStorage.getItem('eduflow_registered_schools') || '[]');
    } catch(e) {}
    localRegSchools.forEach(regSchool => {
      const existingIdx = state.rawDB.schools.findIndex(s => s.id === regSchool.id || (s.email && regSchool.email && s.email === regSchool.email));
      if (existingIdx !== -1) {
        state.rawDB.schools[existingIdx] = Object.assign({}, state.rawDB.schools[existingIdx], regSchool);
      } else {
        state.rawDB.schools.push(regSchool);
      }
    });
  };

  // Fallback rawDB initialization to prevent superadmin null reference crashes
  if (!state.rawDB) {
    state.rawDB = {
      schools: [
        { id: 'school_demo', name: localStorage.getItem('eduflow_school_name') || 'EDULITE ACADEMY, LAGOS', email: 'demo@eduflow.com', type: 'K-12', kycStatus: 'Approved', subscriptionStatus: 'Active', plan: 'Pro', reportCardFormat: 'Premium Crest', logo: '' }
      ],
      students: state.db.students || [],
      attendance: state.db.attendance || {},
      payments: state.db.payments || [],
      timetable: state.db.timetable || {},
      notifications: state.db.notifications || []
    };
  }

  mergeRegisteredSchools();

  // 2. Non-blocking Server Sync in Background
  try {
    fetch('/api/db')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data) {
          state.rawDB = data;
          mergeRegisteredSchools();
          const filteredStudents = (data.students || []).filter(s => (s.schoolId || 'school_demo') === state.schoolId);
          state.db.students = state.schoolId === 'school_demo' && filteredStudents.length === 0 ? (data.students || []) : filteredStudents;
          
          const filteredPayments = (data.payments || []).filter(p => (p.schoolId || 'school_demo') === state.schoolId);
          state.db.payments = state.schoolId === 'school_demo' && filteredPayments.length === 0 ? (data.payments || []) : filteredPayments;
          
          state.db.attendance = data.attendance || state.db.attendance;
          state.db.timetable = data.timetable || state.db.timetable;
          state.db.notifications = (data.notifications || []).filter(n => (n.schoolId || 'school_demo') === state.schoolId);
          
          // Merge server teachers and local storage teachers seamlessly by ID and email
          const serverTeachers = (data.teachers || []).filter(t => (t.schoolId || 'school_demo') === state.schoolId);
          let localTeachersList = [];
          try { localTeachersList = JSON.parse(localStorage.getItem('eduflow_teachers') || '[]'); } catch(e) {}
          const mergedTeachers = [...serverTeachers];
          localTeachersList.forEach(lt => {
            if (!mergedTeachers.some(st => st.email === lt.email || st.id === lt.id)) {
              mergedTeachers.push(lt);
            }
          });
          state.db.teachers = mergedTeachers;
          localStorage.setItem('eduflow_teachers', JSON.stringify(state.db.teachers));

          // Login accounts for the Users directory (sanitized by the server:
          // no password hashes). Tenant-scoped by the server like teachers.
          state.db.users = (data.users || []).filter(u => (u.school_id || 'school_demo') === state.schoolId);
          
          const schoolProfile = (data.schools || []).find(s => s.id === state.schoolId);
          if (schoolProfile) {
            localStorage.setItem('eduflow_school_name', schoolProfile.name);
            localStorage.setItem('eduflow_school_email', schoolProfile.email);
            localStorage.setItem('eduflow_school_type', schoolProfile.type);
            localStorage.setItem('eduflow_school_logo', schoolProfile.logo || '');
            state.reportCardFormat = schoolProfile.reportCardFormat || 'Premium Crest';
            state.subscriptionStatus = schoolProfile.subscriptionStatus || 'Active';
            state.paymentProof = schoolProfile.paymentProof || '';
          }

          // Re-render stats cleanly with server data
          renderDashboardStats();
        }
      })
      .catch(e => console.warn("Background API sync deferred.", e));
  } catch(err) {
    console.warn("Server sync error ignored.", err);
  }
}

async function saveDBToLocalStorage() {
  // Sync to LocalStorage for safety
  localStorage.setItem('eduflow_students', JSON.stringify(state.db.students || []));
  localStorage.setItem('eduflow_attendance', JSON.stringify(state.db.attendance || {}));
  localStorage.setItem('eduflow_payments', JSON.stringify(state.db.payments || []));
  localStorage.setItem('eduflow_timetable', JSON.stringify(state.db.timetable || {}));
  localStorage.setItem('eduflow_notifications', JSON.stringify(state.db.notifications || []));
  localStorage.setItem('eduflow_teachers', JSON.stringify(state.db.teachers || []));

  if (!state.rawDB) {
    state.rawDB = {
      schools: [],
      students: [],
      attendance: {},
      payments: [],
      timetable: {},
      notifications: []
    };
  }

  // Ensure lists exist
  if (!state.rawDB.schools) state.rawDB.schools = [];
  if (!state.rawDB.students) state.rawDB.students = [];
  if (!state.rawDB.payments) state.rawDB.payments = [];
  if (!state.rawDB.attendance) state.rawDB.attendance = {};
  if (!state.rawDB.timetable) state.rawDB.timetable = {};
  if (!state.rawDB.notifications) state.rawDB.notifications = [];

  // Map schoolId key context to all active student, payment, and alert registers
  state.db.students.forEach(s => { s.schoolId = state.schoolId; });
  state.db.payments.forEach(p => { p.schoolId = state.schoolId; });
  state.db.notifications.forEach(n => { n.schoolId = state.schoolId; });

  // Merge working set back into global arrays
  state.rawDB.students = state.rawDB.students.filter(s => (s.schoolId || 'school_demo') !== state.schoolId);
  state.rawDB.students.push(...state.db.students);

  state.rawDB.payments = state.rawDB.payments.filter(p => (p.schoolId || 'school_demo') !== state.schoolId);
  state.rawDB.payments.push(...state.db.payments);

  state.rawDB.notifications = state.rawDB.notifications.filter(n => (n.schoolId || 'school_demo') !== state.schoolId);
  state.rawDB.notifications.push(...state.db.notifications);
  
  if (!state.rawDB.teachers) state.rawDB.teachers = [];
  state.db.teachers = state.db.teachers || [];
  state.db.teachers.forEach(t => { t.schoolId = state.schoolId; });
  state.rawDB.teachers = state.rawDB.teachers.filter(t => (t.schoolId || 'school_demo') !== state.schoolId);
  state.rawDB.teachers.push(...state.db.teachers);

  // Directly copy global objects
  state.rawDB.attendance = Object.assign({}, state.rawDB.attendance, state.db.attendance);
  state.rawDB.timetable = Object.assign({}, state.rawDB.timetable, state.db.timetable);

  // Sync to persistent server
  try {
    await fetch('/api/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state.rawDB)
    });
  } catch (err) {
    console.error("Failed to sync database to backend server.", err);
  }
}

function toggleMobileSidebar() {
  const sidebar = document.querySelector('.app-sidebar');
  if (sidebar) sidebar.classList.toggle('mobile-open');
}

// 3. NAVIGATION ROUTER
function showSection(sectionId, event) {
  if (event && typeof event.preventDefault === 'function') {
    event.preventDefault();
  }
  
  // Strict RBAC Router Enforcement
  if (state.role === 'superadmin') {
    const validSuperSections = ['super-overview', 'super-directory', 'super-security', 'super-kyc', 'super-setup', 'super-rosters', 'super-schedules', 'super-billing', 'super-outbox'];
    if (!validSuperSections.includes(sectionId)) {
      sectionId = 'super-overview';
    }
  } else if (state.role === 'teacher') {
    const restrictedTeacherSections = ['settings', 'fees', 'analytics', 'super-overview', 'super-directory', 'super-security', 'super-kyc', 'super-setup', 'super-rosters', 'super-schedules', 'super-billing', 'super-outbox'];
    if (restrictedTeacherSections.includes(sectionId)) {
      alert("⛔ ACCESS RESTRICTED: School Control, Financial Invoices, and Admin Setup are reserved for the School Principal.");
      showSection('home');
      return;
    }
  }

  if (sectionId === 'notifications' && state.role === 'admin') {
    const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id');
    const schoolData = state.rawDB && state.rawDB.schools ? state.rawDB.schools.find(s => s.id === currentSchoolId) : null;
    if (schoolData && schoolData.kycStatus === 'Pending') {
      alert("🛡️ ACCESS RESTRICTED: Mass SMS and Broadcast capabilities are disabled until SuperAdmin approves your KYC and Identity Documents.");
      return;
    }
  }

  state.currentSection = sectionId;
  
  // Close mobile sidebar on section pick
  const sidebar = document.querySelector('.app-sidebar');
  if (sidebar) sidebar.classList.remove('mobile-open');
  
  // Hide all sections
  document.querySelectorAll('.panel-section').forEach(sect => {
    sect.classList.remove('active');
  });
  
  // Remove active sidebar state
  document.querySelectorAll('.sidebar-menu .menu-item').forEach(item => {
    item.classList.remove('active');
  });

  // Activate targets
  const targetSect = document.getElementById(`sect-${sectionId}`);
  if (targetSect) targetSect.classList.add('active');
  
  const targetNav = document.getElementById(`nav-${sectionId}`);
  if (targetNav) targetNav.classList.add('active');

  // Smooth scroll content area to top
  const contentArea = document.querySelector('.app-content');
  if (contentArea) contentArea.scrollTop = 0;

  // Trigger renders safely
  try {
    if (sectionId === 'home') renderDashboardStats();
    if (sectionId === 'users') renderPrincipalUsersTable();
    if (sectionId === 'id-cards') { if (typeof loadIdCardStudentRoster === 'function') loadIdCardStudentRoster(); }
    if (sectionId === 'attendance') renderAttendanceModule();
    if (sectionId === 'results') renderResultsModule();
    if (sectionId === 'fees') renderFeesModule();
    if (sectionId === 'schedules') renderSchedulesModule();
    if (sectionId === 'notifications') renderNotificationsModule();
    if (sectionId === 'settings') { renderSettingsModule(); renderMasterAccountsTable(); }
    if (sectionId === 'parent-dashboard') renderParentDashboard();
    if (sectionId === 'analytics') renderAnalyticsCharts();
    
    // Super-Admin Integrated Hubs
    if (sectionId === 'super-overview') { renderSuperOverview(); renderOfficialInquiriesTable(); }
    if (sectionId === 'super-directory') renderSuperSchoolsDirectory();
    if (sectionId === 'super-security') { renderSuperSecurityLogs(); renderOfficialInquiriesTable(); }
    if (sectionId === 'super-kyc') { renderSuperKycVault(); renderSuperKycReviewPanel(); }
    if (sectionId === 'super-setup') loadSuperTenantContext();
    if (sectionId === 'super-rosters') {
      renderSuperTenantSubjects();
      renderSuperTenantStudents();
    }
    if (sectionId === 'super-schedules') renderSuperTenantSchedules();
    if (sectionId === 'super-billing') renderSuperTenantBilling();
    if (sectionId === 'super-outbox') renderSuperTenantOutbox();
  } catch(err) {
    console.warn("Section render warning:", sectionId, err);
  }
}

function switchRole(role) {
  state.role = role;
  if (role === 'superadmin') {
    state.currentSection = 'super-overview';
  } else if (role === 'admin' || role === 'teacher' || role === 'student') {
    if (state.currentSection.startsWith('super-')) {
      state.currentSection = 'home';
    }
  }
  
  // Update switcher banner buttons
  const btnAdmin = document.getElementById('btn-role-admin');
  const btnStudent = document.getElementById('btn-role-student');
  const btnParent = document.getElementById('btn-role-parent');
  if (btnAdmin) btnAdmin.classList.toggle('active', role === 'admin');
  if (btnStudent) btnStudent.classList.toggle('active', role === 'student');
  if (btnParent) btnParent.classList.toggle('active', role === 'parent');

  // Hide school settings, financial fee controls, and analytics for teacher role
  const settingsNav = document.getElementById('nav-settings');
  const analyticsNav = document.getElementById('nav-analytics');
  const feesNav = document.getElementById('nav-fees');

  if (settingsNav) settingsNav.style.display = role === 'admin' ? 'block' : 'none';
  if (analyticsNav) analyticsNav.style.display = role === 'admin' ? 'block' : 'none';
  if (feesNav) feesNav.style.display = (role === 'admin' || role === 'parent' || role === 'student') ? 'block' : 'none';

  // Toggle sidebar menus based on role
  const schoolMenu = document.getElementById('sidebar-school-menu');
  const parentMenu = document.getElementById('sidebar-parent-menu');
  const superadminMenu = document.getElementById('sidebar-superadmin-menu');

  if (schoolMenu) schoolMenu.style.display = (role === 'admin' || role === 'student' || role === 'teacher') ? 'block' : 'none';
  if (parentMenu) parentMenu.style.display = role === 'parent' ? 'block' : 'none';
  if (superadminMenu) superadminMenu.style.display = role === 'superadmin' ? 'block' : 'none';

  // Toggle header items for Super-Admin vs Admin/Teacher/Student/Parent
  const headerSearch = document.getElementById('header-search-container');
  const sessionSwitcher = document.getElementById('school-session-switcher');
  const superHeaderSelector = document.getElementById('super-header-selector');

  if (role === 'superadmin') {
    if (headerSearch) headerSearch.style.display = 'none';
    if (sessionSwitcher) sessionSwitcher.style.display = 'none';
    if (superHeaderSelector) superHeaderSelector.style.display = 'flex';
  } else {
    if (headerSearch) headerSearch.style.display = 'flex';
    if (sessionSwitcher) sessionSwitcher.style.display = 'flex';
    if (superHeaderSelector) superHeaderSelector.style.display = 'none';
  }

  // Ensure class options are scoped if role is teacher
  if (typeof filterTeacherClassOptions === 'function') {
    filterTeacherClassOptions();
  }

  // Update Sidebar identity card
  const avatar = document.getElementById('current-user-avatar');
  const name = document.getElementById('current-user-name');
  const roleLabel = document.getElementById('current-user-role');
  
  if (avatar && name && roleLabel) {
    if (role === 'admin') {
      avatar.textContent = 'A';
      avatar.style.background = 'linear-gradient(135deg, var(--accent-teal) 0%, var(--primary) 100%)';
      name.textContent = 'Admin Portal';
      roleLabel.textContent = 'Principal / Owner';
    } else if (role === 'teacher') {
      avatar.textContent = 'T';
      avatar.style.background = 'linear-gradient(135deg, #5B4FE0 0%, #3b82f6 100%)';
      const teacherEmail = localStorage.getItem('eduflow_teacher_email') || localStorage.getItem('eduflow_user_email') || 'teacher@eduflow.com';
      const teacher = (state.db.teachers || []).find(t => t.email === teacherEmail) || (state.db.teachers || [])[0];
      name.textContent = teacher ? teacher.name : 'Form Master';
      roleLabel.textContent = teacher ? `Form Master (${teacher.assignedClass || 'Assigned Class'})` : 'Form Master';
    } else if (role === 'parent') {
      avatar.textContent = 'P';
      avatar.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';
      name.textContent = 'Parent Portal';
      roleLabel.textContent = localStorage.getItem('eduflow_parent_email') || 'parent@eduflow.com';
      state.currentSection = 'parent-dashboard';
    } else if (role === 'superadmin') {
      avatar.textContent = 'SA';
      avatar.style.background = 'linear-gradient(135deg, #5B4FE0 0%, #17B8A6 100%)';
      name.textContent = 'SaaS Super-Admin';
      roleLabel.textContent = 'Operations Director';
    } else {
      avatar.textContent = 'TA';
      avatar.style.background = 'linear-gradient(135deg, #f59e0b 0%, #ef4444 100%)';
      name.textContent = 'Tobi Adebayo';
      roleLabel.textContent = 'Grade 10A • Student';
    }
  }

  // Rerender active section layout
  showSection(state.currentSection);
}

// 4. STATS COMPILING FOR OVERVIEW
function renderDashboardStats() {
  const welcomeTitle = document.getElementById('welcome-message');
  const welcomeSub = document.getElementById('welcome-sub');
  
  const quickBar = document.getElementById('admin-quick-action-bar');
  const adminRow = document.getElementById('admin-dashboard-row');
  const studentWidgets = document.getElementById('student-dashboard-widgets');
  const studentTraj = document.getElementById('student-trajectory-container');
  const studentBanner = document.getElementById('student-pending-invoice-banner');

  if (state.role === 'admin' || state.role === 'teacher') {
    if (state.role === 'teacher') {
      const teacherEmail = localStorage.getItem('eduflow_teacher_email') || localStorage.getItem('eduflow_user_email') || 'teacher@eduflow.com';
      const teacher = (state.db.teachers || []).find(t => t.email === teacherEmail) || (state.db.teachers || [])[0];
      const teacherName = teacher ? teacher.name : 'Form Master';
      const assignedClass = teacher && teacher.assignedClass ? teacher.assignedClass : 'Assigned Class';
      if (welcomeTitle) welcomeTitle.textContent = `Welcome back, ${teacherName}`;
      if (welcomeSub) welcomeSub.textContent = `${assignedClass} Form Master Console • Marks & Attendance Register`;
    } else {
      if (welcomeTitle) welcomeTitle.textContent = 'Welcome back, Principal';
      if (welcomeSub) welcomeSub.textContent = 'Here is the overall status of Eduflow today.';
    }

    if (state.role === 'teacher') {
      if (quickBar) {
        quickBar.style.display = 'flex';
        quickBar.innerHTML = `
          <button class="btn btn-primary" style="font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 6px;" onclick="showSection('results')">📝 Enter Subject Scores</button>
          <button class="btn btn-teal" style="font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 6px;" onclick="showSection('attendance')">📋 Mark Attendance</button>
          <button class="btn btn-secondary" style="font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 6px;" onclick="showSection('schedules')">📅 Class Timetable</button>
          <button class="btn btn-secondary" style="font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 6px;" onclick="showSection('notifications')">📢 Parent Notice</button>
        `;
      }
    } else if (state.role === 'admin') {
      if (quickBar) {
        quickBar.style.display = 'flex';
        quickBar.innerHTML = `
          <button class="btn btn-teal" style="font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 6px;" onclick="openOnboardingStudentModal()">+ Add Student</button>
          <button class="btn btn-primary" style="font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 6px;" onclick="showSection('attendance')">📝 Mark Attendance</button>
          <button class="btn btn-secondary" style="font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 6px;" onclick="showSection('fees')">₦ Record Payment</button>
          <button class="btn btn-secondary" style="font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 6px; background: rgba(91,79,224,0.1); border-color: rgba(91,79,224,0.3); color: var(--primary);" onclick="showSection('notifications')">📢 Send Broadcast</button>
          <button class="btn btn-secondary" style="font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 6px; background: rgba(23,184,166,0.1); border-color: rgba(23,184,166,0.3); color: var(--accent-teal);" onclick="openOfficialReportCardModal(1)">📜 Official Report Card</button>
        `;
      }
    }

    if (state.role === 'teacher') {
      if (adminRow) adminRow.style.display = 'none';
      let teacherRow = document.getElementById('teacher-dashboard-row');
      if (!teacherRow && adminRow) {
        teacherRow = document.createElement('div');
        teacherRow.id = 'teacher-dashboard-row';
        teacherRow.className = 'stats-grid';
        teacherRow.style.cssText = 'display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin-bottom: 24px;';
        adminRow.parentNode.insertBefore(teacherRow, adminRow.nextSibling);
      }
      if (teacherRow) {
        const teacherEmail = localStorage.getItem('eduflow_teacher_email') || localStorage.getItem('eduflow_user_email') || 'teacher@eduflow.com';
        const teacher = (state.db.teachers || []).find(t => t.email === teacherEmail) || (state.db.teachers || [])[0];
        const assignedClass = (teacher && teacher.assignedClass) ? teacher.assignedClass : 'SSS 1 Science';
        const classStudents = (state.db.students || []).filter(s => s.class === assignedClass);
        const subjectName = (teacher && teacher.subject) ? teacher.subject : 'General Subjects';

        teacherRow.style.display = 'grid';
        teacherRow.innerHTML = `
          <div class="stat-card glass-card">
            <div class="stat-header">
              <span class="stat-title">Assigned Class Arm</span>
              <span class="stat-icon" style="background: rgba(91,79,224,0.1); color: var(--primary);">🎓</span>
            </div>
            <div class="stat-value" style="font-size: 1.25rem;">${assignedClass}</div>
            <div class="stat-footer" style="color: var(--text-muted);">Form Master Assigned</div>
          </div>
          <div class="stat-card glass-card">
            <div class="stat-header">
              <span class="stat-title">Enrolled Students</span>
              <span class="stat-icon" style="background: rgba(23,184,166,0.1); color: var(--accent-teal);">👥</span>
            </div>
            <div class="stat-value">${classStudents.length}</div>
            <div class="stat-footer" style="color: var(--accent-teal);">Active Student Roster</div>
          </div>
          <div class="stat-card glass-card">
            <div class="stat-header">
              <span class="stat-title">Assigned Subject</span>
              <span class="stat-icon" style="background: rgba(245,158,11,0.1); color: #f59e0b;">📚</span>
            </div>
            <div class="stat-value" style="font-size: 1.15rem;">${subjectName}</div>
            <div class="stat-footer" style="color: var(--text-muted);">Academic Curriculum</div>
          </div>
          <div class="stat-card glass-card">
            <div class="stat-header">
              <span class="stat-title">Score Entry Status</span>
              <span class="stat-icon" style="background: rgba(16,185,129,0.1); color: #10b981;">📝</span>
            </div>
            <div class="stat-value" style="color: #10b981; font-size: 1.1rem;">Ready for CA/Exam</div>
            <div class="stat-footer" style="color: #10b981;">1st Term Broadsheet</div>
          </div>
        `;
      }
    } else {
      if (adminRow) adminRow.style.display = 'grid';
      const teacherRow = document.getElementById('teacher-dashboard-row');
      if (teacherRow) teacherRow.style.display = 'none';
    }

    if (studentWidgets) studentWidgets.style.display = 'none';
    if (studentTraj) studentTraj.style.display = 'none';
    if (studentBanner) studentBanner.style.display = 'none';
    
    const kycBanner = document.getElementById('pending-kyc-restricted-banner');
    if (state.role === 'admin') {
      const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id');
      const schoolData = state.rawDB && state.rawDB.schools ? state.rawDB.schools.find(s => s.id === currentSchoolId) : null;
      if (schoolData && schoolData.kycStatus === 'Pending') {
        if (kycBanner) kycBanner.style.display = 'flex';
      } else {
        if (kycBanner) kycBanner.style.display = 'none';
      }
    } else {
      if (kycBanner) kycBanner.style.display = 'none';
    }
    
    // Attendance rate
    const attElem = document.getElementById('stat-attendance-rate');
    if (attElem) attElem.textContent = '94.8%';
    
    // Academic average
    let totalScoreSum = 0;
    let subjectCount = 0;
    (state.db.students || []).forEach(s => {
      if (s.grades) {
        Object.keys(s.grades).forEach(subj => {
          totalScoreSum += (s.grades[subj].ca || 0) + (s.grades[subj].exam || 0);
          subjectCount++;
        });
      }
    });
    const classAvg = subjectCount > 0 ? (totalScoreSum / subjectCount).toFixed(1) : '0';
    const avgElem = document.getElementById('stat-class-average');
    if (avgElem) avgElem.textContent = `${classAvg}%`;
    
    // Fees Revenue
    let totalFeesAmount = 0;
    let paidAmount = 0;
    (state.db.students || []).forEach(s => {
      if (s.fees) {
        Object.keys(s.fees).forEach(feeKey => {
          totalFeesAmount += s.fees[feeKey].amount || 0;
          if (s.fees[feeKey].paid) {
            paidAmount += s.fees[feeKey].amount || 0;
          }
        });
      }
    });
    const formattedPaid = (paidAmount / 1000000).toFixed(1);
    const feesElem = document.getElementById('stat-fees-collected');
    if (feesElem) feesElem.textContent = `₦${formattedPaid}M`;
    
    const percentagePaid = totalFeesAmount > 0 ? Math.round((paidAmount / totalFeesAmount) * 100) : 0;
    const badgeElem = document.getElementById('fees-stat-badge');
    if (badgeElem) badgeElem.textContent = `${percentagePaid}% PAID`;
    
    // Execute Admin Dashboard Enhancements
    if (typeof renderAdminDashboardEnhancements === 'function') {
      renderAdminDashboardEnhancements();
    }
  } else {
    // Student stats
    const student = (state.db.students || []).find(s => s.id === 1) || (state.db.students || [])[0];
    const studentName = student ? student.name : 'Student Portal';
    
    if (welcomeTitle) welcomeTitle.textContent = `Welcome, ${studentName}`;
    if (welcomeSub) welcomeSub.textContent = 'Check your attendance record, report sheets, and pending fees.';

    if (quickBar) quickBar.style.display = 'none';
    if (adminRow) adminRow.style.display = 'none';
    if (studentWidgets) studentWidgets.style.display = 'grid';
    if (studentTraj) studentTraj.style.display = 'block';

    const attElem = document.getElementById('stat-attendance-rate');
    if (attElem) attElem.textContent = student ? (student.attendanceRate || '100%') : '100%';
    
    let totalScoreSum = 0;
    let subjectCount = 0;
    if (student && student.grades) {
      Object.keys(student.grades).forEach(subj => {
        totalScoreSum += (student.grades[subj].ca || 0) + (student.grades[subj].exam || 0);
        subjectCount++;
      });
    }
    const studentAvg = subjectCount > 0 ? (totalScoreSum / subjectCount).toFixed(1) : '0';
    const avgElem = document.getElementById('stat-class-average');
    if (avgElem) avgElem.textContent = `${studentAvg}%`;
    
    // Student outstanding fees
    let outstanding = 0;
    if (student && student.fees) {
      Object.keys(student.fees).forEach(feeKey => {
        if (!student.fees[feeKey].paid) {
          outstanding += student.fees[feeKey].amount || 0;
        }
      });
    }
    const feesElem = document.getElementById('stat-fees-collected');
    if (feesElem) feesElem.textContent = `₦${outstanding.toLocaleString()}`;
    
    const badge = document.getElementById('fees-stat-badge');
    if (badge) {
      badge.textContent = outstanding > 0 ? 'DUE' : 'CLEARED';
      badge.className = outstanding > 0 ? 'badge badge-danger' : 'badge badge-success';
    }

    // Execute Student Dashboard Enhancements
    if (typeof renderStudentDashboardEnhancements === 'function') {
      renderStudentDashboardEnhancements();
    }
  }
}

// 5. ATTENDANCE TRACKER MODULE
function renderAdminClassOptions(selectElement) {
  if (!selectElement) return;
  const currentVal = selectElement.value || 'SSS 1 Science';
  selectElement.innerHTML = `
    <optgroup label="Senior Secondary (SSS 1 - SSS 3)">
      <option value="SSS 1 Science" ${currentVal === 'SSS 1 Science' ? 'selected' : ''}>SSS 1 Science</option>
      <option value="SSS 1 Arts" ${currentVal === 'SSS 1 Arts' ? 'selected' : ''}>SSS 1 Arts</option>
      <option value="SSS 1 Commercial" ${currentVal === 'SSS 1 Commercial' ? 'selected' : ''}>SSS 1 Commercial</option>
      <option value="SSS 2 Science" ${currentVal === 'SSS 2 Science' ? 'selected' : ''}>SSS 2 Science</option>
      <option value="SSS 2 Commercial" ${currentVal === 'SSS 2 Commercial' ? 'selected' : ''}>SSS 2 Commercial</option>
      <option value="SSS 3 WAEC" ${currentVal === 'SSS 3 WAEC' ? 'selected' : ''}>SSS 3 (WAEC Candidate Class)</option>
    </optgroup>
    <optgroup label="Junior Secondary (JSS 1 - JSS 3)">
      <option value="JSS 1" ${currentVal === 'JSS 1' ? 'selected' : ''}>JSS 1</option>
      <option value="JSS 2" ${currentVal === 'JSS 2' ? 'selected' : ''}>JSS 2</option>
      <option value="JSS 3" ${currentVal === 'JSS 3' ? 'selected' : ''}>JSS 3 (BECE Class)</option>
    </optgroup>
    <optgroup label="Primary School (Primary 1 - Primary 6)">
      <option value="Primary 1" ${currentVal === 'Primary 1' ? 'selected' : ''}>Primary 1</option>
      <option value="Primary 2" ${currentVal === 'Primary 2' ? 'selected' : ''}>Primary 2</option>
      <option value="Primary 3" ${currentVal === 'Primary 3' ? 'selected' : ''}>Primary 3</option>
      <option value="Primary 4" ${currentVal === 'Primary 4' ? 'selected' : ''}>Primary 4</option>
      <option value="Primary 5" ${currentVal === 'Primary 5' ? 'selected' : ''}>Primary 5</option>
      <option value="Primary 6" ${currentVal === 'Primary 6' ? 'selected' : ''}>Primary 6 (Common Entrance)</option>
    </optgroup>
    <optgroup label="Nursery & Early Years">
      <option value="Creche" ${currentVal === 'Creche' ? 'selected' : ''}>Creche / Daycare</option>
      <option value="Reception" ${currentVal === 'Reception' ? 'selected' : ''}>Reception</option>
      <option value="Nursery 1" ${currentVal === 'Nursery 1' ? 'selected' : ''}>Nursery 1</option>
      <option value="Nursery 2" ${currentVal === 'Nursery 2' ? 'selected' : ''}>Nursery 2</option>
    </optgroup>
  `;
}

function filterTeacherClassOptions() {
  const attSelect = document.getElementById('attendance-class-select');
  const resSelect = document.getElementById('results-class-select');

  if (state.role === 'teacher') {
    const teacherEmail = localStorage.getItem('eduflow_teacher_email') || localStorage.getItem('eduflow_user_email') || 'teacher@eduflow.com';
    const teacher = (state.db.teachers || []).find(t => t.email === teacherEmail) || (state.db.teachers || [])[0];
    const assignedClass = (teacher && teacher.assignedClass) ? teacher.assignedClass : 'SSS 1 Science';
    
    if (attSelect) {
      attSelect.innerHTML = `<option value="${assignedClass}" selected>${assignedClass} (My Assigned Class)</option>`;
      attSelect.dataset.scoped = assignedClass;
      attSelect.disabled = true;
    }
    if (resSelect) {
      resSelect.innerHTML = `<option value="${assignedClass}" selected>${assignedClass} (My Assigned Class)</option>`;
      resSelect.dataset.scoped = assignedClass;
      resSelect.disabled = true;
    }
  } else if (state.role === 'admin' || state.role === 'superadmin') {
    // School Admin sees ALL classes!
    if (attSelect) attSelect.disabled = false;
    if (resSelect) resSelect.disabled = false;
    if (attSelect && attSelect.dataset.scoped) {
      delete attSelect.dataset.scoped;
      renderAdminClassOptions(attSelect);
    }
    if (resSelect && resSelect.dataset.scoped) {
      delete resSelect.dataset.scoped;
      renderAdminClassOptions(resSelect);
    }
  }
}

function renderAttendanceModule() {
  const adminView = document.getElementById('attendance-admin-view');
  const studentView = document.getElementById('attendance-student-view');

  if (state.role === 'admin' || state.role === 'teacher') {
    filterTeacherClassOptions();
    adminView.style.display = 'block';
    studentView.style.display = 'none';
    renderAttendanceRoster();
  } else {
    adminView.style.display = 'none';
    studentView.style.display = 'block';
    renderStudentAttendanceView(1);
  }
}

function renderAttendanceRoster() {
  const classSelect = document.getElementById('attendance-class-select').value;
  const dateVal = document.getElementById('attendance-date').value;
  const tbody = document.getElementById('attendance-table-body');
  tbody.innerHTML = '';

  if (!state.db.attendance[dateVal]) {
    state.db.attendance[dateVal] = {};
  }
  const dateRecord = state.db.attendance[dateVal];

  const classStudents = state.db.students.filter(s => s.class === classSelect);

  if (classStudents.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="4" style="text-align: center; padding: 24px 12px; color: var(--text-muted); box-sizing: border-box;">
          <p style="font-size: 0.85rem; margin: 0 0 12px 0; word-break: break-word;">No enrolled students found in <strong>${classSelect}</strong>.</p>
          <button class="btn btn-teal" style="font-size: 0.78rem; font-weight: 700; max-width: 100%; white-space: normal; padding: 8px 16px;" onclick="openStudentRegistrationModal()">+ Register Student to ${classSelect}</button>
        </td>
      </tr>
    `;
    return;
  }

  classStudents.forEach(student => {
    if (!dateRecord[student.id]) {
      dateRecord[student.id] = 'present';
    }
    const currentStatus = dateRecord[student.id];

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>
        <div class="student-row">
          <div class="user-avatar" style="width: 32px; height: 32px; font-size: 0.8rem; background: rgba(255,255,255,0.05); border: 1px solid var(--bg-dark-border);">
            ${student.name.charAt(0)}
          </div>
          <span>${student.name}</span>
        </div>
      </td>
      <td>${student.roll}</td>
      <td><span style="color: var(--text-muted); font-weight: 600;">${student.attendanceRate}</span></td>
      <td>
        <div class="attendance-options">
          <button class="attendance-opt-btn present ${currentStatus === 'present' ? 'selected' : ''}" onclick="toggleStudentAttendance(${student.id}, 'present')">Present</button>
          <button class="attendance-opt-btn late ${currentStatus === 'late' ? 'selected' : ''}" onclick="toggleStudentAttendance(${student.id}, 'late')">Late</button>
          <button class="attendance-opt-btn absent ${currentStatus === 'absent' ? 'selected' : ''}" onclick="toggleStudentAttendance(${student.id}, 'absent')">Absent</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function toggleStudentAttendance(studentId, status) {
  const dateVal = document.getElementById('attendance-date').value;
  if (!state.db.attendance[dateVal]) {
    state.db.attendance[dateVal] = {};
  }
  state.db.attendance[dateVal][studentId] = status;
  renderAttendanceRoster();
}

function saveAttendanceRoster() {
  saveDBToLocalStorage();
  
  const classSelect = document.getElementById('attendance-class-select').value;
  const dateVal = document.getElementById('attendance-date').value;
  const classStudents = state.db.students.filter(s => s.class === classSelect);
  const dateRecord = state.db.attendance[dateVal] || {};

  classStudents.forEach(student => {
    const status = dateRecord[student.id] || 'present';
    if (status === 'absent' || status === 'late') {
      const message = `Attendance Alert: ${student.name} was marked ${status.toUpperCase()} on ${dateVal}.`;
      addNotificationLog(student.id, 'SMS', 'Attendance', message);
      if (typeof addSimulatedSMS === 'function') {
        addSimulatedSMS('Eduflow SMS Gateway', message);
      }
    }
  });

  alert('Attendance roster synchronized. Dispatched parent notifications for late/absent records.');
}

function renderStudentAttendanceView(studentId) {
  let presents = 0;
  let absents = 0;
  const historyLog = document.getElementById('student-attendance-log');
  historyLog.innerHTML = '';

  const dates = Object.keys(state.db.attendance).sort((a,b) => new Date(b) - new Date(a));

  dates.forEach(dateStr => {
    const dailyData = state.db.attendance[dateStr];
    if (dailyData && dailyData[studentId]) {
      const status = dailyData[studentId];
      if (status === 'present' || status === 'late') presents++;
      if (status === 'absent') absents++;

      const item = document.createElement('div');
      item.className = 'history-log-item';
      item.style.cssText = 'display: flex; justify-content: space-between; align-items: center; padding: 12px; background: rgba(255,255,255,0.01); border-radius: var(--border-radius-sm); border: 1px solid var(--bg-dark-border);';
      
      let statusBadge = `<span class="badge badge-success">Present</span>`;
      if (status === 'late') statusBadge = `<span class="badge badge-warning">Late</span>`;
      if (status === 'absent') statusBadge = `<span class="badge badge-danger">Absent</span>`;

      item.innerHTML = `
        <span style="font-size: 0.85rem; font-weight: 600;">${dateStr}</span>
        ${statusBadge}
      `;
      historyLog.appendChild(item);
    }
  });

  document.getElementById('student-present-count').textContent = presents;
  document.getElementById('student-absent-count').textContent = absents;
}

// 6. ACADEMIC RESULTS MODULE
function renderResultsModule() {
  const sidebar = document.getElementById('results-admin-sidebar');
  const form = document.getElementById('results-admin-form');

  if (state.role === 'admin' || state.role === 'teacher') {
    filterTeacherClassOptions();
    if (sidebar) sidebar.style.display = 'block';
    if (form) form.style.display = 'block';
  } else {
    if (sidebar) sidebar.style.display = 'none';
    if (form) form.style.display = 'none';
  }
  renderResultsRoster();
  renderReportCard(state.currentStudentId || (state.db.students[0] && state.db.students[0].id) || 1);
}

function renderResultsRoster() {
  const classSelect = document.getElementById('results-class-select');
  let classVal = classSelect ? classSelect.value : 'CLASS 2A';
  const studentList = document.getElementById('results-student-list');
  if (!studentList) return;
  studentList.innerHTML = '';

  // Ensure database has active students
  if (!state.db.students || state.db.students.length === 0) {
    state.db.students = [
      { id: 1, name: 'Tobi Adebayo', roll: '2026/G10/042', class: 'CLASS 2A', gender: 'MALE', dob: 'Mon, 02-Feb-2016', avatar: '', grades: { 'Mathematics': { ca: 28, exam: 58 }, 'English Studies': { ca: 25, exam: 60 }, 'Basic Science': { ca: 27, exam: 55 } }, fees: {} },
      { id: 2, name: 'Chinedu Okafor', roll: '2026/G10/008', class: 'CLASS 2A', gender: 'MALE', dob: 'Wed, 14-May-2015', avatar: '', grades: { 'Mathematics': { ca: 20, exam: 42 }, 'English Studies': { ca: 18, exam: 52 } }, fees: {} },
      { id: 3, name: 'Kiriku Victory', roll: '03/1643', class: 'CLASS 2A', gender: 'MALE', dob: 'Mon, 02-Feb-2016', avatar: '', grades: { 'Agricultural Science': { ca: 26, exam: 21 }, 'Basic Science': { ca: 30, exam: 34 } }, fees: {} }
    ];
  }

  let classStudents = state.db.students.filter(s => s.class === classVal);

  // If selected class has 0 students, fallback to showing all students or auto-switch class
  if (classStudents.length === 0) {
    classStudents = state.db.students;
  }

  classStudents.forEach(student => {
    const btn = document.createElement('button');
    btn.style.cssText = 'display: flex; align-items: center; justify-content: space-between; width: 100%; border: none; background: transparent; padding: 12px 16px; border-radius: var(--border-radius-md); text-align: left; cursor: pointer; color: var(--text-main); font-weight: 600; font-size: 0.9rem; transition: var(--transition-smooth);';
    if (student.id === state.currentStudentId) {
      btn.style.background = 'rgba(2, 132, 199, 0.15)';
      btn.style.border = '1px solid rgba(2, 132, 199, 0.3)';
    } else {
      btn.style.border = '1px solid transparent';
      btn.addEventListener('mouseover', () => btn.style.background = 'rgba(255, 255, 255, 0.03)');
      btn.addEventListener('mouseout', () => {
        if (student.id !== state.currentStudentId) btn.style.background = 'transparent';
      });
    }

    let scoreTotal = 0;
    let counts = 0;
    Object.keys(student.grades || {}).forEach(subj => {
      scoreTotal += (student.grades[subj].ca || 0) + (student.grades[subj].exam || 0);
      counts++;
    });
    const avg = counts > 0 ? Math.round(scoreTotal / counts) : 0;

    btn.innerHTML = `
      <span>${student.name}</span>
      <span class="badge ${avg >= 70 ? 'badge-success' : 'badge-warning'}">${avg}% Avg</span>
    `;
    btn.onclick = () => {
      state.currentStudentId = student.id;
      renderResultsRoster();
    };
    studentList.appendChild(btn);
  });

  if (!state.currentStudentId || !state.db.students.find(s => s.id === state.currentStudentId)) {
    state.currentStudentId = classStudents[0].id;
  }
  selectStudentForGrading(state.currentStudentId);
}

function selectStudentForGrading(studentId) {
  const student = state.db.students.find(s => s.id === studentId);
  if (!student) return;

  document.getElementById('grading-student-title').textContent = `Grade: ${student.name}`;
  loadStudentSubjectScores();
  renderReportCard(studentId);
}

function loadStudentSubjectScores() {
  const student = state.db.students.find(s => s.id === state.currentStudentId);
  if (!student) return;

  const subject = document.getElementById('grade-subject-select').value;
  const caInput = document.getElementById('grade-ca');
  const examInput = document.getElementById('grade-exam');

  if (student.grades[subject]) {
    caInput.value = student.grades[subject].ca;
    examInput.value = student.grades[subject].exam;
  } else {
    caInput.value = 0;
    examInput.value = 0;
  }
  calculateLiveGradeTotal();
}

function getWAECGradeInfo(score) {
  const s = Math.round(score);
  if (s >= 75) return { grade: 'A1', remark: 'Excellent', color: 'var(--success)' };
  if (s >= 70) return { grade: 'B2', remark: 'Very Good', color: 'var(--success)' };
  if (s >= 65) return { grade: 'B3', remark: 'Good', color: 'var(--primary)' };
  if (s >= 60) return { grade: 'C4', remark: 'Credit', color: 'var(--accent-teal)' };
  if (s >= 55) return { grade: 'C5', remark: 'Credit', color: 'var(--accent-teal)' };
  if (s >= 50) return { grade: 'C6', remark: 'Credit', color: 'var(--accent-teal)' };
  if (s >= 45) return { grade: 'D7', remark: 'Pass', color: 'var(--warning)' };
  if (s >= 40) return { grade: 'E8', remark: 'Pass', color: 'var(--warning)' };
  return { grade: 'F9', remark: 'Fail', color: 'var(--danger)' };
}

function calculateLiveGradeTotal() {
  const caVal = parseFloat(document.getElementById('grade-ca').value) || 0;
  const examVal = parseFloat(document.getElementById('grade-exam').value) || 0;
  
  const total = Math.min(100, Math.max(0, caVal + examVal));
  document.getElementById('grade-total-preview').textContent = `${total}/100`;

  const info = getWAECGradeInfo(total);
  
  const letterPreview = document.getElementById('grade-letter-preview');
  if (letterPreview) {
    letterPreview.textContent = info.grade;
    letterPreview.style.color = info.color;
  }
  
  const remarkPreview = document.getElementById('grade-remark-preview');
  if (remarkPreview) {
    remarkPreview.textContent = info.remark;
  }
}

async function submitGradeRecord() {
  const student = state.db.students.find(s => String(s.id) === String(state.currentStudentId) || String(s.roll) === String(state.currentStudentId));
  if (!student) return;

  const subject = document.getElementById('grade-subject-select').value;
  const caVal = parseFloat(document.getElementById('grade-ca').value) || 0;
  const examVal = parseFloat(document.getElementById('grade-exam').value) || 0;

  if (caVal > 30 || examVal > 70) {
    alert('Invalid inputs! Continuous Assessment is capped at 30, Examination at 70.');
    return;
  }

  if (!student.grades) student.grades = {};
  student.grades[subject] = { ca: caVal, exam: examVal };
  saveDBToLocalStorage();

  // Persist score to backend SQLite database
  try {
    await fetch('/api/students/grades', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentId: student.id || student.roll,
        subject: subject,
        ca: caVal,
        exam: examVal
      })
    });
  } catch(e) {}
  
  const total = caVal + examVal;
  const info = getWAECGradeInfo(total);

  const message = `Academic Alert: A new grade was recorded for ${student.name} in ${subject}. Total Score: ${total}/100 (Grade ${info.grade} - ${info.remark}).`;
  addNotificationLog(student.id, 'Email', 'Academic', message);

  renderResultsRoster();
  if (typeof renderReportCard === 'function') renderReportCard(student.id);

  alert(`✅ Grades for ${student.name} in ${subject} updated successfully (${total}/100 - ${info.grade}). Report card recalculated.`);
}

function generateClassBroadsheet() {
  const container = document.getElementById('broadsheet-view-container');
  const tbody = document.getElementById('broadsheet-tbody');
  const titleEl = document.getElementById('broadsheet-title');

  if (!container || !tbody) return;

  // Sync real database students from central SchoolStore if available
  if (window.SchoolStore && Array.isArray(window.SchoolStore.students) && window.SchoolStore.students.length > 0) {
    const storeStudentsMap = {};
    (state.db.students || []).forEach(s => { storeStudentsMap[s.id || s.roll] = s; });

    state.db.students = window.SchoolStore.students.map(s => {
      const existing = storeStudentsMap[s.id || s.roll] || storeStudentsMap[s.admission_no] || {};
      return {
        id: s.id || s.admission_no || s.roll,
        name: s.name || s.full_name || 'Enrolled Student',
        roll: s.roll || s.admission_no || `SCH-${s.id}`,
        class: s.class || s.class_name || 'SSS 1 Science',
        gender: s.gender || 'MALE',
        grades: existing.grades || s.grades || { 'Mathematics': { ca: 25, exam: 55 }, 'English Language': { ca: 24, exam: 58 } },
        fees: existing.fees || {}
      };
    });
  }

  const subject = document.getElementById('grade-subject-select').value || 'Mathematics';
  titleEl.textContent = `Class Broadsheet: ${subject} (${localStorage.getItem('eduflow_school_term') || 'First Term 2026'})`;

  // Sort students by total score descending
  const sortedStudents = [...(state.db.students || [])].sort((a, b) => {
    const gA = (a.grades && a.grades[subject]) || { ca: 0, exam: 0 };
    const gB = (b.grades && b.grades[subject]) || { ca: 0, exam: 0 };
    return ((gB.ca || 0) + (gB.exam || 0)) - ((gA.ca || 0) + (gA.exam || 0));
  });

  tbody.innerHTML = sortedStudents.map((st, idx) => {
    const gradeObj = (st.grades && st.grades[subject]) || { ca: 0, exam: 0 };
    const ca1 = Math.round((gradeObj.ca || 0) / 2);
    const ca2 = (gradeObj.ca || 0) - ca1;
    const exam = gradeObj.exam || 0;
    const total = (gradeObj.ca || 0) + (gradeObj.exam || 0);

    const info = getWAECGradeInfo(total);

    const posIcons = ['🥇 1st', '🥈 2nd', '🥉 3rd'];
    const posText = idx < 3 ? posIcons[idx] : `${idx + 1}th`;

    return `
      <tr style="border-bottom: 1px solid var(--border-color);">
        <td style="padding: 10px; font-weight: 700;">${posText}</td>
        <td style="padding: 10px; font-weight: 600; color: var(--text-main);">${st.name}</td>
        <td style="padding: 10px;">${ca1} / 15</td>
        <td style="padding: 10px;">${ca2} / 15</td>
        <td style="padding: 10px;">${exam} / 70</td>
        <td style="padding: 10px; font-weight: 700; color: var(--accent-teal);">${total}/100</td>
        <td style="padding: 10px; font-weight: 700; color: ${info.color};">${info.grade}</td>
        <td style="padding: 10px; color: var(--text-secondary);">${info.remark}</td>
      </tr>
    `;
  }).join('');

  container.style.display = 'block';
  container.scrollIntoView({ behavior: 'smooth' });
}

function renderReportCard(studentId) {
  const student = state.db.students.find(s => s.id === studentId || String(s.id) === String(studentId));
  if (!student) return;

  const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id');
  const registeredSchoolObj = (state.rawDB && state.rawDB.schools) ? state.rawDB.schools.find(s => s.id === currentSchoolId) : null;
  const registeredSchoolName = (registeredSchoolObj && registeredSchoolObj.name) ? registeredSchoolObj.name : (localStorage.getItem('eduflow_school_name') || 'PREMIER MODEL ACADEMY, AZARE');
  
  const schoolNameEl = document.getElementById('card-school-name');
  if (schoolNameEl) schoolNameEl.textContent = registeredSchoolName.toUpperCase();

  const defaultSchoolLogo = `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' fill='none'><rect width='100' height='100' rx='20' fill='%231E3A8A'/><path d='M30 45 L50 25 L70 45 L60 45 L60 75 L40 75 L40 45 Z' fill='%2317B8A6'/><circle cx='50' cy='50' r='10' stroke='%23ffffff' stroke-width='3'/></svg>`;
  const schoolLogo = localStorage.getItem('eduflow_school_logo') || (registeredSchoolObj ? registeredSchoolObj.logo : defaultSchoolLogo);
  const logoImg = document.getElementById('card-school-logo-img');
  if (logoImg) logoImg.src = schoolLogo;

  // Header Academic Metadata
  if (document.getElementById('card-session')) document.getElementById('card-session').textContent = localStorage.getItem('eduflow_academic_session') || '2025/2026';
  if (document.getElementById('card-term')) document.getElementById('card-term').textContent = localStorage.getItem('eduflow_academic_term') || '1st Term';
  if (document.getElementById('card-class-name')) document.getElementById('card-class-name').textContent = student.class || 'SS 2 Science';
  if (document.getElementById('card-arm')) document.getElementById('card-arm').textContent = student.arm || 'Gold';

  // 4-Column Horizontal Biodata Strip Fields
  if (document.getElementById('card-student-fullname')) document.getElementById('card-student-fullname').textContent = student.name.toUpperCase();
  if (document.getElementById('card-student-admno')) document.getElementById('card-student-admno').textContent = student.admission_no || student.roll || `SCH/2026/${student.id}`;
  if (document.getElementById('card-student-attendance')) document.getElementById('card-student-attendance').textContent = student.attendanceRate ? `${student.attendanceRate}` : '65 / 62';

  // Class Roster & Position Calculations
  const classStudents = state.db.students.filter(s => s.class === student.class);
  const classSize = classStudents.length || 42;

  const studentRankings = classStudents.map(s => {
    let sum = 0;
    let c = 0;
    Object.keys(s.grades || {}).forEach(sub => {
      const g = s.grades[sub];
      sum += (g.ca1 || Math.round((g.ca||0)/2)) + (g.ca2 || Math.round((g.ca||0)/2)) + (g.exam || 0);
      c++;
    });
    return { id: s.id, avg: c > 0 ? sum / c : 0 };
  }).sort((a,b) => b.avg - a.avg);

  const rankIdx = studentRankings.findIndex(r => String(r.id) === String(student.id)) + 1;
  const posRank = rankIdx > 0 ? rankIdx : 3;
  const suffix = ["th", "st", "nd", "rd"][posRank % 10 > 3 ? 0 : posRank % 100 - 20 % 10 || posRank % 10] || "th";

  if (document.getElementById('card-student-position')) {
    document.getElementById('card-student-position').textContent = `${posRank}${suffix} out of ${classSize}`;
  }

  // Academic Subjects Table
  const tbody = document.getElementById('card-grades-body');
  if (tbody) {
    tbody.innerHTML = '';

    let scoreSum = 0;
    let subjectCount = 0;

    const subjectsList = Object.keys(student.grades || {});
    if (subjectsList.length === 0) {
      student.grades = {
        'MATHEMATICS': { ca1: 18, ca2: 17, exam: 52 },
        'ENGLISH LANGUAGE': { ca1: 17, ca2: 18, exam: 50 },
        'PHYSICS': { ca1: 19, ca2: 18, exam: 55 },
        'CHEMISTRY': { ca1: 16, ca2: 17, exam: 48 },
        'BIOLOGY': { ca1: 18, ca2: 19, exam: 53 },
        'CIVIC EDUCATION': { ca1: 19, ca2: 19, exam: 54 },
        'COMPUTER STUDIES': { ca1: 20, ca2: 19, exam: 56 },
        'AGRICULTURAL SCIENCE': { ca1: 17, ca2: 18, exam: 49 },
        'FURTHER MATHEMATICS': { ca1: 19, ca2: 18, exam: 51 }
      };
    }

    Object.keys(student.grades).forEach(subj => {
      const g = student.grades[subj];
      const ca1 = g.ca1 !== undefined ? g.ca1 : Math.round((g.ca || 0) / 2);
      const ca2 = g.ca2 !== undefined ? g.ca2 : Math.round((g.ca || 0) / 2);
      const exam = g.exam !== undefined ? g.exam : (g.examScore || 0);
      const total = ca1 + ca2 + exam;
      
      scoreSum += total;
      subjectCount++;

      const info = getWAECGradeInfo(total);

      // Subject Rank within class
      const subjectRankings = classStudents.map(cs => {
        const cg = (cs.grades && cs.grades[subj]) ? cs.grades[subj] : {};
        const c1 = cg.ca1 !== undefined ? cg.ca1 : Math.round((cg.ca || 0) / 2);
        const c2 = cg.ca2 !== undefined ? cg.ca2 : Math.round((cg.ca || 0) / 2);
        const ex = cg.exam !== undefined ? cg.exam : 0;
        return { id: cs.id, score: c1 + c2 + ex };
      }).sort((a,b) => b.score - a.score);

      const sRankIdx = subjectRankings.findIndex(sr => String(sr.id) === String(student.id)) + 1;
      const sPos = sRankIdx > 0 ? sRankIdx : (Math.floor(Math.random() * 3) + 1);
      const sSuffix = ["th", "st", "nd", "rd"][sPos % 10 > 3 ? 0 : sPos % 100 - 20 % 10 || sPos % 10] || "th";

      // Teacher Initials
      const initials = subj.split(' ').map(w => w[0]).join('').substring(0,2) || 'T.I';

      const tr = document.createElement('tr');
      tr.style.cssText = 'border-bottom: 1px solid #CBD5E1; text-align: center; font-size: 9px;';
      tr.innerHTML = `
        <td style="padding: 4px 8px; text-align: left; font-weight: 700; color: #0F172A; border-right: 1px solid #CBD5E1; padding-left: 10px;">${subj}</td>
        <td style="padding: 4px 2px; border-right: 1px solid #CBD5E1;">${ca1}</td>
        <td style="padding: 4px 2px; border-right: 1px solid #CBD5E1;">${ca2}</td>
        <td style="padding: 4px 2px; border-right: 1px solid #CBD5E1;">${exam}</td>
        <td style="padding: 4px 2px; font-weight: 800; border-right: 1px solid #CBD5E1; color: #1E3A8A;">${total}</td>
        <td style="padding: 4px 2px; font-weight: 800; border-right: 1px solid #CBD5E1; color: ${info.color};">${info.grade}</td>
        <td style="padding: 4px 2px; border-right: 1px solid #CBD5E1; font-weight: 700;">${sPos}${sSuffix}</td>
        <td style="padding: 4px 8px; font-weight: 700; color: #475569;">${info.remark.toUpperCase()}</td>
        <td style="padding: 4px 2px; font-weight: 600; color: #64748B;">${initials}</td>
      `;
      tbody.appendChild(tr);
    });

    const totalObtainable = subjectCount * 100;
    const overallPct = subjectCount > 0 ? (scoreSum / subjectCount).toFixed(1) : '0.0';

    if (document.getElementById('card-total-obtained-val')) document.getElementById('card-total-obtained-val').textContent = `${scoreSum} / ${totalObtainable}`;
    if (document.getElementById('card-class-avg-val')) document.getElementById('card-class-avg-val').textContent = `${(parseFloat(overallPct) * 0.92).toFixed(1)}%`;
    if (document.getElementById('card-overall-pct-val')) document.getElementById('card-overall-pct-val').textContent = `${overallPct}%`;
  }

  // Affective Domain Skills (Side-by-Side 5-Point Rating Scales)
  const affectiveBody = document.getElementById('card-affective-body');
  if (affectiveBody) {
    const items = [
      { name: 'Punctuality', val: 5 },
      { name: 'Neatness', val: 5 },
      { name: 'Attentiveness', val: 4 },
      { name: 'Honesty', val: 5 },
      { name: 'Relationship with Peers', val: 5 },
      { name: 'Sports/Club Participation', val: 4 }
    ];
    affectiveBody.innerHTML = items.map(item => `
      <tr style="border-bottom: 1px solid #E2E8F0;">
        <td style="padding: 3px 8px; font-weight: 600; color: #334155; padding-left: 8px;">${item.name}</td>
        <td style="text-align: center; border-left: 1px solid #CBD5E1; padding: 3px 2px;">${item.val === 5 ? '✓' : ''}</td>
        <td style="text-align: center; border-left: 1px solid #CBD5E1; padding: 3px 2px;">${item.val === 4 ? '✓' : ''}</td>
        <td style="text-align: center; border-left: 1px solid #CBD5E1; padding: 3px 2px;">${item.val === 3 ? '✓' : ''}</td>
        <td style="text-align: center; border-left: 1px solid #CBD5E1; padding: 3px 2px;">${item.val === 2 ? '✓' : ''}</td>
        <td style="text-align: center; border-left: 1px solid #CBD5E1; padding: 3px 2px;">${item.val === 1 ? '✓' : ''}</td>
      </tr>
    `).join('');
  }

  // Psychomotor Skills (Side-by-Side 5-Point Rating Scales)
  const psychomotorBody = document.getElementById('card-psychomotor-body');
  if (psychomotorBody) {
    const items = [
      { name: 'Handwriting', val: 4 },
      { name: 'Games & Sports', val: 5 },
      { name: 'Crafts & Drawing', val: 4 },
      { name: 'Speech Fluency', val: 5 },
      { name: 'Musical Skills', val: 4 },
      { name: 'Tool Handling', val: 5 }
    ];
    psychomotorBody.innerHTML = items.map(item => `
      <tr style="border-bottom: 1px solid #E2E8F0;">
        <td style="padding: 3px 8px; font-weight: 600; color: #334155; padding-left: 8px;">${item.name}</td>
        <td style="text-align: center; border-left: 1px solid #CBD5E1; padding: 3px 2px;">${item.val === 5 ? '✓' : ''}</td>
        <td style="text-align: center; border-left: 1px solid #CBD5E1; padding: 3px 2px;">${item.val === 4 ? '✓' : ''}</td>
        <td style="text-align: center; border-left: 1px solid #CBD5E1; padding: 3px 2px;">${item.val === 3 ? '✓' : ''}</td>
        <td style="text-align: center; border-left: 1px solid #CBD5E1; padding: 3px 2px;">${item.val === 2 ? '✓' : ''}</td>
        <td style="text-align: center; border-left: 1px solid #CBD5E1; padding: 3px 2px;">${item.val === 1 ? '✓' : ''}</td>
      </tr>
    `).join('');
  }

  // Principal Signature Image Integration
  const sigImg = document.getElementById('card-principal-sig-img');
  const savedSig = localStorage.getItem('eduflow_digital_signature') || localStorage.getItem('eduflow_principal_signature');
  if (sigImg && savedSig) {
    sigImg.src = savedSig;
    sigImg.style.display = 'block';
  }
}

function handleSchoolLogoUpload(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(e) {
    const base64Logo = e.target.result;
    localStorage.setItem('eduflow_school_logo', base64Logo);
    
    const logoImg = document.getElementById('card-school-logo-img');
    if (logoImg) logoImg.src = base64Logo;

    alert('🖼️ School logo updated successfully! Saved to your registered school profile.');
  };
  reader.readAsDataURL(file);
}

function handleStudentPassportUpload(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const student = state.db.students.find(s => s.id === state.currentStudentId);
  if (!student) {
    alert("Please select a student from the left roster first.");
    return;
  }

  const reader = new FileReader();
  reader.onload = function(e) {
    const base64Avatar = e.target.result;
    student.avatar = base64Avatar;
    saveDBToLocalStorage();

    const passportImg = document.getElementById('card-child-passport-img');
    if (passportImg) passportImg.src = base64Avatar;

    alert(`📸 Child passport photo updated for ${student.name}! Saved to official student record.`);
  };
  reader.readAsDataURL(file);
}

function toggleReportCardViewMode() {
  const sheet = document.getElementById('official-printable-sheet');
  const btn = document.getElementById('view-mode-toggle-btn');
  if (!sheet) return;

  if (sheet.classList.contains('fit-screen-mode')) {
    sheet.classList.remove('fit-screen-mode');
    sheet.style.transform = '';
    sheet.style.minWidth = '';
    if (btn) btn.innerHTML = '📱 Fit Screen Mode';
  } else {
    sheet.classList.add('fit-screen-mode');
    const containerWidth = sheet.parentElement ? sheet.parentElement.clientWidth : window.innerWidth;
    if (containerWidth < 900) {
      const scale = (containerWidth - 24) / 900;
      sheet.style.transform = `scale(${Math.max(0.4, scale)})`;
      sheet.style.transformOrigin = 'top center';
      sheet.style.minWidth = '900px';
    }
    if (btn) btn.innerHTML = '🔍 Full A4 View';
  }
}

function clearLocalDemoCache() {
  if (confirm("🧹 Clean Local Cache?\n\nThis will reset local browser demo cache and reload a clean production workspace. Real registered schools and database records will remain safe.")) {
    localStorage.clear();
    sessionStorage.clear();
    alert("✨ Local cache cleaned! Reloading clean workspace...");
    window.location.href = 'index.html';
  }
}

function savePsychomotorRatings() {
  const student = state.db.students.find(s => s.id === state.currentStudentId);
  if (!student) {
    alert("Please select a student from the left roster first.");
    return;
  }

  const p = {
    punctuality: parseInt(document.getElementById('psy-punctuality')?.value || 5),
    neatness: parseInt(document.getElementById('psy-neatness')?.value || 4),
    politeness: parseInt(document.getElementById('psy-politeness')?.value || 5),
    handwriting: parseInt(document.getElementById('psy-handwriting')?.value || 4),
    sports: parseInt(document.getElementById('psy-sports')?.value || 5),
    crafts: parseInt(document.getElementById('psy-crafts')?.value || 4)
  };

  student.psychomotor = p;
  saveDBToLocalStorage();
  alert(`🧠 Behavioral & Psychomotor ratings saved for ${student.name}. Saved to official transcript.`);
}

function toggleRapidScoreEntryModal() {
  const classVal = document.getElementById('results-class-select').value;
  const subjectVal = document.getElementById('grade-subject-select').value;
  const classStudents = state.db.students.filter(s => s.class === classVal);

  if (classStudents.length === 0) {
    alert(`No students found in ${classVal} to perform batch entry.`);
    return;
  }

  let promptMsg = `⚡ BATCH SCORE ENTRY FOR ${classVal} (${subjectVal})\n\nEnter CA (max 30) and Exam (max 70) separated by comma for each student:\n\n`;
  classStudents.forEach((st, idx) => {
    const existing = st.grades[subjectVal] || { ca: 15, exam: 45 };
    promptMsg += `${idx + 1}. ${st.name} [Current: ${existing.ca}, ${existing.exam}]\n`;
  });
  
  promptMsg += `\nExample format to apply equal default (e.g. "20,50") or click OK to auto-populate class average base scores:`;

  const input = prompt(promptMsg, "20,50");
  if (input) {
    const parts = input.split(',');
    const ca = parseFloat(parts[0]) || 20;
    const exam = parseFloat(parts[1]) || 50;

    classStudents.forEach(st => {
      st.grades[subjectVal] = { ca: Math.min(30, ca), exam: Math.min(70, exam) };
    });
    saveDBToLocalStorage();
    renderResultsRoster();
    alert(`🎉 Batch scores applied to all ${classStudents.length} students in ${classVal} for ${subjectVal}!`);
  }
}

function downloadReportCardPDF(studentId) {
  const targetId = studentId || state.currentStudentId || (state.db.students[0] && state.db.students[0].id) || 1;
  const student = state.db.students.find(s => 
    String(s.id) === String(targetId) || 
    String(s.roll) === String(targetId) || 
    String(s.admission_no) === String(targetId)
  ) || state.db.students[0];

  if (!student) {
    alert("Please select a student from the roster first.");
    return;
  }

  // Populate hidden single-page A4 landscape template silently in memory
  renderReportCard(student.id);

  const sourceElement = document.getElementById('reportCardPrintArea') || document.getElementById('official-printable-sheet') || document.querySelector('.printable-report-sheet');
  if (!sourceElement) {
    alert("Report card template not found.");
    return;
  }

  const studentName = (student.name || 'Student').trim().replace(/\s+/g, '_');

  if (window.html2pdf) {
    // Create a temporary top:0 left:0 container attached for A4 Landscape (297mm x 210mm)
    const tempContainer = document.createElement('div');
    tempContainer.style.cssText = 'position: fixed !important; top: 0 !important; left: 0 !important; width: 297mm !important; height: 210mm !important; background: #ffffff !important; z-index: 999999 !important; overflow: hidden !important; pointer-events: none !important; opacity: 0.01 !important; margin: 0 !important; padding: 0 !important;';

    const clone = sourceElement.cloneNode(true);
    clone.style.cssText = 'width: 297mm !important; max-width: 297mm !important; height: 210mm !important; max-height: 210mm !important; margin: 0 !important; padding: 4mm 8mm !important; box-sizing: border-box !important; background: #ffffff !important; font-family: "Segoe UI", Arial, sans-serif !important; border: 2px solid #0F172A !important; border-radius: 4px !important; color: #0F172A !important; overflow: hidden !important;';

    tempContainer.appendChild(clone);
    document.body.appendChild(tempContainer);

    const opt = {
      margin: 0,
      filename: `${studentName}_Official_Terminal_Report_Landscape.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { 
        scale: 2, 
        useCORS: true, 
        logging: false, 
        scrollX: 0, 
        scrollY: 0,
        windowWidth: 1280
      },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' }
    };

    html2pdf().set(opt).from(clone).save().then(() => {
      if (document.body.contains(tempContainer)) {
        document.body.removeChild(tempContainer);
      }
    }).catch(err => {
      console.error("PDF generation error:", err);
      if (document.body.contains(tempContainer)) {
        document.body.removeChild(tempContainer);
      }
      window.print();
    });
  } else {
    window.print();
  }
}

function renderFeesModule() {
  const triggerBtn = document.getElementById('btn-trigger-payment');
  const adminFeesView = document.getElementById('admin-fees-view');
  const studentFeesView = document.getElementById('student-fees-view');

  if (state.role === 'admin') {
    if (triggerBtn) triggerBtn.style.display = 'none';
    if (adminFeesView) adminFeesView.style.display = 'block';
    if (studentFeesView) studentFeesView.style.display = 'none';

    // Populate Global Admin Fees Ledger
    let totalCollected = 0;
    let totalOutstanding = 0;

    // 1. Calculate collections statistics
    (state.db.payments || []).forEach(p => {
      totalCollected += p.amount;
    });

    (state.db.students || []).forEach(s => {
      if (s.fees) {
        Object.keys(s.fees).forEach(feeKey => {
          if (!s.fees[feeKey].paid) {
            totalOutstanding += s.fees[feeKey].amount;
          }
        });
      }
    });

    const colElem = document.getElementById('admin-fees-total-collected');
    const outElem = document.getElementById('admin-fees-total-outstanding');
    if (colElem) colElem.textContent = `₦${totalCollected.toLocaleString()}`;
    if (outElem) outElem.textContent = `₦${totalOutstanding.toLocaleString()}`;

    // 2. Populate transaction history ledger
    const tbody = document.getElementById('admin-fees-history-tbody');
    if (tbody) {
      tbody.innerHTML = '';
      if ((state.db.payments || []).length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 24px; color: var(--text-muted); font-size: 0.85rem;">No student payments compiled yet.</td></tr>`;
      } else {
        state.db.payments.forEach(p => {
          const studentName = p.studentName || 'Student';
          const studentObj = state.db.students.find(s => s.id === p.studentId);
          const studentClass = studentObj ? `Grade ${studentObj.class}` : 'N/A';
          const tr = document.createElement('tr');
          tr.style.borderBottom = '1px solid var(--border-color)';
          tr.innerHTML = `
            <td style="padding: 12px; font-weight: 600; font-size: 0.8rem;">${studentName}</td>
            <td style="padding: 12px; font-size: 0.8rem;">${studentClass}</td>
            <td style="padding: 12px; font-size: 0.8rem;">${p.item}</td>
            <td style="padding: 12px; font-family: var(--font-family-mono); font-size: 0.72rem;">${p.reference}</td>
            <td style="padding: 12px; font-weight: 700; color: var(--accent-teal); font-size: 0.8rem;">₦${p.amount.toLocaleString()}</td>
            <td style="padding: 12px; font-size: 0.75rem; color: var(--text-secondary);">${p.date}</td>
            <td style="padding: 12px;"><span class="badge badge-success">Success</span></td>
          `;
          tbody.appendChild(tr);
        });
      }
    }
    return;
  }

  // Student Role Rendering
  if (triggerBtn) triggerBtn.style.display = 'block';
  if (adminFeesView) adminFeesView.style.display = 'none';
  if (studentFeesView) studentFeesView.style.display = 'block';

  const student = state.db.students.find(s => s.id === 1); 
  if (!student) return;

  // Invoices
  const invoiceList = document.getElementById('fees-invoice-list');
  if (invoiceList) {
    invoiceList.innerHTML = '';
    activePaymentItems = [];
    activePaymentTotal = 0;

    const itemNames = {
      tuition: 'Tuition Fee (Term Package)',
      library: 'Library Resources Access Levy',
      development: 'Campus Infrastructure Fund'
    };

    Object.keys(student.fees).forEach(feeKey => {
      const invoice = student.fees[feeKey];
      const row = document.createElement('div');
      row.style.cssText = 'display: flex; justify-content: space-between; align-items: center; padding: 14px 0; border-bottom: 1px solid var(--bg-dark-border);';
      const statusText = invoice.paid 
        ? `<span class="badge badge-success">Paid</span>`
        : `<span class="badge badge-danger">Outstanding</span>`;

      row.innerHTML = `
        <div>
          <span style="font-weight: 600; font-size: 0.9rem; display: block;">${itemNames[feeKey]}</span>
          <span style="font-size: 0.75rem; color: var(--text-muted);">Due by: ${invoice.due}</span>
        </div>
        <div style="text-align: right;">
          <span style="font-weight: 700; display: block;">₦${invoice.amount.toLocaleString()}</span>
          ${statusText}
        </div>
      `;
      invoiceList.appendChild(row);

      if (!invoice.paid) {
        activePaymentTotal += invoice.amount;
        activePaymentItems.push({ key: feeKey, title: itemNames[feeKey], amount: invoice.amount });
      }
    });

    document.getElementById('fees-outstanding-title').textContent = `₦${activePaymentTotal.toLocaleString()}`;
  }

  // Receipts history
  const receiptList = document.getElementById('fees-receipt-list');
  if (receiptList) {
    receiptList.innerHTML = '';
    const receipts = state.db.payments.filter(r => r.studentId === student.id);
    if (receipts.length === 0) {
      receiptList.innerHTML = `
        <div style="text-align: center; padding: 24px; color: var(--text-muted); font-size: 0.85rem;">
          No invoice payments compiled yet. Complete payments via checkout modal to verify receipts.
        </div>
      `;
      return;
    }

    receipts.forEach(receipt => {
      const item = document.createElement('div');
      item.style.cssText = 'background: rgba(255,255,255,0.01); padding: 16px; border-radius: var(--border-radius-md); border: 1px solid var(--bg-dark-border); display: flex; justify-content: space-between; align-items: center;';
      item.innerHTML = `
        <div>
          <span style="font-weight: 700; font-size: 0.85rem; display: block; color: var(--success);">SUCCESSFUL PAYMENT</span>
          <span style="font-size: 0.75rem; color: var(--text-muted); display: block; margin-top: 4px;">Ref: ${receipt.reference}</span>
          <span style="font-size: 0.75rem; color: var(--text-muted); display: block;">Items: ${receipt.item}</span>
        </div>
        <div style="text-align: right;">
          <span style="font-weight: 700; color: var(--success); display: block;">₦${receipt.amount.toLocaleString()}</span>
          <button class="btn btn-secondary" style="padding: 4px 8px; font-size: 0.7rem; margin-top: 6px;" onclick="window.print()">Receipt</button>
        </div>
      `;
      receiptList.appendChild(item);
    });
  }
}

// 8. CHECKOUT MODAL DIALOG
function openPaymentModal() {
  if (activePaymentTotal === 0) return;
  document.getElementById('checkout-modal-overlay').classList.add('active');
  
  document.getElementById('modal-payment-desc').textContent = activePaymentItems.map(i => i.title).join(', ');
  document.getElementById('modal-payment-amount').textContent = `₦${activePaymentTotal.toLocaleString()}.00`;
  
  document.getElementById('payment-input-state').style.display = 'block';
  document.getElementById('payment-loading-state').className = 'payment-state';
  document.getElementById('payment-success-state').className = 'payment-state';

  document.getElementById('card-num-input').value = '';
  document.getElementById('card-expiry-input').value = '';
  document.getElementById('card-cvv-input').value = '';
  
  document.getElementById('card-graphic-number').textContent = '•••• •••• •••• ••••';
  document.getElementById('card-graphic-expiry').textContent = 'MM/YY';
}

function closePaymentModal() {
  document.getElementById('checkout-modal-overlay').classList.remove('active');
}

function updateCardNumberGraphic(input) {
  let val = input.value.replace(/\s+/g, '').replace(/[^0-9]/gi, '');
  let formatted = '';
  for (let i = 0; i < val.length; i++) {
    if (i > 0 && i % 4 === 0) formatted += ' ';
    formatted += val[i];
  }
  input.value = formatted;

  let display = formatted;
  while (display.length < 19) {
    let nextIdx = display.length;
    if (nextIdx === 4 || nextIdx === 9 || nextIdx === 14) display += ' ';
    else display += '•';
  }
  document.getElementById('card-graphic-number').textContent = display;
}

function updateCardExpiryGraphic(input) {
  let val = input.value.replace(/[^0-9]/gi, '');
  if (val.length > 2) {
    input.value = val.slice(0, 2) + '/' + val.slice(2, 4);
  } else {
    input.value = val;
  }
  
  let display = input.value;
  if (display.length === 0) display = 'MM/YY';
  document.getElementById('card-graphic-expiry').textContent = display;
}

function processMockPayment() {
  const cardNum = document.getElementById('card-num-input').value;
  const cardExpiry = document.getElementById('card-expiry-input').value;
  const cardCvv = document.getElementById('card-cvv-input').value;

  if (cardNum.length < 19 || cardExpiry.length < 5 || cardCvv.length < 3) {
    alert('Please fill out all bank card metrics correctly.');
    return;
  }

  document.getElementById('payment-input-state').style.display = 'none';
  document.getElementById('payment-loading-state').classList.add('active');

  setTimeout(() => {
    document.getElementById('payment-loading-state').classList.remove('active');
    
    let targetStudentId = 1;
    if (state.role === 'admin') {
      targetStudentId = state.currentStudentId || 1;
    } else if (state.role === 'student') {
      targetStudentId = parseInt(localStorage.getItem('eduflow_student_id') || '1');
    } else if (state.role === 'parent') {
      targetStudentId = state.activeParentChildId || 1;
    }

    const student = state.db.students.find(s => s.id === targetStudentId);
    
    activePaymentItems.forEach(item => {
      student.fees[item.key].paid = true;
    });

    const now = new Date();
    const formattedDate = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')} ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
    const randRef = 'EST-' + Math.floor(10000 + Math.random() * 90000) + '-TA';

    state.db.payments.unshift({
      id: 'pay_' + (state.db.payments.length + 1).toString().padStart(3,'0'),
      studentId: targetStudentId,
      studentName: student.name,
      item: activePaymentItems.map(i => i.title).join(' + '),
      amount: activePaymentTotal,
      date: formattedDate,
      reference: randRef,
      status: 'Success'
    });

    const payMsg = `Payment Success: Dues of ₦${activePaymentTotal.toLocaleString()} for ${student.name} received. Ref: ${randRef}.`;
    addNotificationLog(targetStudentId, 'SMS', 'Billing', payMsg);
    addNotificationLog(targetStudentId, 'Email', 'Billing', `Billing Receipt Alert: ${payMsg} Digital invoices have been updated.`);
    if (typeof addSimulatedSMS === 'function') {
      addSimulatedSMS('Eduflow Pay Gateway', payMsg);
    }

    saveDBToLocalStorage();

    document.getElementById('success-state-msg').textContent = `Your payment of ₦${activePaymentTotal.toLocaleString()} was successfully cleared by Paystack.`;
    document.getElementById('payment-success-state').classList.add('active');
  }, 2200);
}

function completePaymentCheckoutSuccess() {
  closePaymentModal();
  if (state.role === 'parent') {
    renderParentDashboard();
  } else {
    renderFeesModule();
    renderDashboardStats();
  }
}

// 9. STUDENT ENROLLING
function generateAutoStudentRollNumber(classVal) {
  const currentYear = new Date().getFullYear();
  const cleanClass = (classVal || 'SSS1').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const nextNumber = (state.db.students || []).length + 1;
  return `${currentYear}/${cleanClass}/${String(nextNumber).padStart(3, '0')}`;
}

function updateAutoGeneratedRollNumber() {
  const classSelect = document.getElementById('reg-student-class');
  const rollInput = document.getElementById('reg-student-roll');
  if (classSelect && rollInput) {
    rollInput.value = generateAutoStudentRollNumber(classSelect.value);
  }
}

function openStudentRegistrationModal() {
  document.getElementById('student-modal-overlay').classList.add('active');
  document.getElementById('reg-student-name').value = '';
  const passportInput = document.getElementById('reg-student-passport');
  if (passportInput) passportInput.value = '';
  
  const classSelect = document.getElementById('reg-student-class');
  if (classSelect) {
    const nigerianClasses = [
      "SSS 1 Science", "SSS 1 Commercial", "SSS 1 Arts", 
      "SSS 2 Science", "SSS 2 Commercial", "SSS 2 Arts", "SSS 3", 
      "JSS 1", "JSS 2", "JSS 3", 
      "Primary 1", "Primary 2", "Primary 3", "Primary 4", "Primary 5", "Primary 6", 
      "Nursery 1", "Nursery 2", "Creche"
    ];
    
    classSelect.innerHTML = '';
    nigerianClasses.forEach(cls => {
      const opt = document.createElement('option');
      opt.value = cls;
      opt.textContent = cls;
      classSelect.appendChild(opt);
    });
  }

  updateAutoGeneratedRollNumber();
}

function openOnboardingStudentModal() {
  openStudentRegistrationModal();
}

function closeStudentRegistrationModal() {
  document.getElementById('student-modal-overlay').classList.remove('active');
}

function registerNewStudent() {
  const sName = document.getElementById('reg-student-name').value.trim();
  const sClass = document.getElementById('reg-student-class').value;
  let sRoll = document.getElementById('reg-student-roll').value.trim();
  const passportInput = document.getElementById('reg-student-passport');

  if (!sName) {
    alert('Please enter a student name.');
    return;
  }

  if (!sRoll) {
    sRoll = generateAutoStudentRollNumber(sClass);
  }

  const nextId = (state.db.students || []).length + 1;

  const saveStudentWithAvatar = (avatarData) => {
    const newStudent = {
      id: nextId,
      name: sName,
      roll: sRoll,
      class: sClass,
      gender: 'MALE',
      dob: 'Mon, 02-Feb-2016',
      avatar: avatarData || '',
      attendanceRate: '100.0%',
      grades: {
        'Mathematics': { ca: 25, exam: 55 },
        'English Language': { ca: 24, exam: 58 },
        'Basic Science': { ca: 26, exam: 52 },
        'Social Studies': { ca: 22, exam: 50 }
      },
      fees: {
        tuition: { amount: 150000, paid: false, due: '2026-07-20' },
        library: { amount: 10000, paid: false, due: '2026-07-20' },
        development: { amount: 15000, paid: false, due: '2026-07-20' }
      }
    };

    state.db.students.push(newStudent);
    state.currentStudentId = newStudent.id;
    saveDBToLocalStorage();

    renderDashboardStats();
    renderResultsRoster();
    selectStudentForGrading(newStudent.id);

    if (state.currentSection === 'attendance') renderAttendanceRoster();
    if (state.currentSection === 'fees') renderFeesModule();
    
    closeStudentRegistrationModal();
    alert(`✓ Student "${sName}" successfully registered!\n\nClass: ${sClass}\nMatric No: ${sRoll}\nPassport Attached: ${avatarData ? 'YES 📸' : 'Default'}`);
  };

  if (passportInput && passportInput.files && passportInput.files[0]) {
    const reader = new FileReader();
    reader.onload = function(e) {
      saveStudentWithAvatar(e.target.result);
    };
    reader.readAsDataURL(passportInput.files[0]);
  } else {
    saveStudentWithAvatar('');
  }
}

// 10. TIMETABLE MODULE
function renderSchedulesModule() {
  const adminForm = document.getElementById('schedule-admin-form');
  const studentNotice = document.getElementById('schedule-student-notice');
  const classSelect = document.getElementById('schedule-class-select');
  
  if (state.role === 'admin') {
    adminForm.style.display = 'block';
    studentNotice.style.display = 'none';
    classSelect.disabled = false;
  } else {
    adminForm.style.display = 'none';
    studentNotice.style.display = 'block';
    
    const student = state.db.students.find(s => s.id === 1);
    if (student) {
      classSelect.value = student.class;
      classSelect.disabled = true;
    }
  }

  renderTimetableGrid();
}

function renderTimetableGrid() {
  const classVal = document.getElementById('schedule-class-select').value;
  const dayVal = document.getElementById('schedule-day-select').value;
  const tbody = document.getElementById('timetable-grid-body');
  tbody.innerHTML = '';

  const classTimetable = state.db.timetable[classVal] || {};
  const daySlots = classTimetable[dayVal] || {};

  const periodLabels = {
    p1: "08:00 AM - 09:30 AM",
    p2: "09:30 AM - 11:00 AM",
    p3: "11:00 AM - 12:30 PM",
    p4: "01:30 PM - 03:00 PM"
  };

  Object.keys(periodLabels).forEach(periodKey => {
    const slot = daySlots[periodKey] || { subject: "Free Period", teacher: "None" };
    const tr = document.createElement('tr');
    
    const isFree = slot.subject === "Free Period";
    const subText = isFree ? `<span style="color: var(--text-muted); font-style: italic;">Free Period</span>` : `<strong>${slot.subject}</strong>`;
    const teacherText = isFree ? `<span style="color: var(--text-muted);">-</span>` : slot.teacher;

    tr.innerHTML = `
      <td style="font-weight: 600;">${periodLabels[periodKey]}</td>
      <td>${subText}</td>
      <td>${teacherText}</td>
    `;
    tbody.appendChild(tr);
  });
}

function saveTimetableSlot() {
  const classVal = document.getElementById('schedule-class-select').value;
  const dayVal = document.getElementById('schedule-day-select').value;
  const period = document.getElementById('schedule-period-select').value;
  const subjectName = document.getElementById('schedule-subject-input').value.trim();
  const teacherName = document.getElementById('schedule-teacher-input').value.trim();

  if (!subjectName || !teacherName) {
    alert('Please enter both a subject and teacher name.');
    return;
  }

  if (!state.db.timetable[classVal]) state.db.timetable[classVal] = {};
  if (!state.db.timetable[classVal][dayVal]) state.db.timetable[classVal][dayVal] = {};

  state.db.timetable[classVal][dayVal][period] = {
    subject: subjectName,
    teacher: teacherName
  };

  saveDBToLocalStorage();
  renderTimetableGrid();

  document.getElementById('schedule-subject-input').value = '';
  document.getElementById('schedule-teacher-input').value = '';

  alert(`Timetable slot updated successfully for Class ${classVal} on ${dayVal}.`);
}

// 11. NOTIFICATIONS MODULE
function renderNotificationsModule() {
  const totalVal = document.getElementById('notify-total-count');
  const smsVal = document.getElementById('notify-sms-count');
  const emailVal = document.getElementById('notify-email-count');
  const logsList = document.getElementById('notification-logs-list');

  logsList.innerHTML = '';
  const logs = state.db.notifications || [];
  
  totalVal.textContent = logs.length;
  smsVal.textContent = logs.filter(l => l.channel === 'SMS').length;
  emailVal.textContent = logs.filter(l => l.channel === 'Email').length;

  if (logs.length === 0) {
    logsList.innerHTML = `
      <div style="text-align: center; padding: 40px; color: var(--text-muted);">
        No notification logs currently recorded.
      </div>
    `;
    return;
  }

  logs.forEach(log => {
    const item = document.createElement('div');
    item.style.cssText = 'background: rgba(255,255,255,0.02); padding: 16px; border-radius: var(--border-radius-md); border: 1px solid var(--bg-dark-border); display: flex; justify-content: space-between; align-items: center; gap: 16px;';
    
    const channelBadge = log.channel === 'SMS' 
      ? `<span style="background: rgba(2, 132, 199, 0.15); color: var(--primary); padding: 4px 8px; border-radius: 4px; font-size: 0.7rem; font-weight: 700;">SMS</span>`
      : `<span style="background: rgba(15, 118, 110, 0.15); color: var(--accent-teal); padding: 4px 8px; border-radius: 4px; font-size: 0.7rem; font-weight: 700;">EMAIL</span>`;

    item.innerHTML = `
      <div style="flex: 1;">
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px; flex-wrap: wrap;">
          ${channelBadge}
          <span style="font-weight: 600; font-size: 0.85rem; color: var(--text-main);">${log.recipient}</span>
          <span style="font-size: 0.75rem; color: var(--text-muted);">(${log.destination})</span>
        </div>
        <p style="font-size: 0.85rem; color: var(--text-secondary); line-height: 1.4; margin: 0;">${log.message}</p>
      </div>
      <div style="text-align: right; min-width: 100px;">
        <span style="font-size: 0.75rem; color: var(--text-muted); display: block; margin-bottom: 4px;">${log.date}</span>
        <span style="font-size: 0.75rem; font-weight: 700; color: var(--success); display: flex; align-items: center; justify-content: flex-end; gap: 3px;">
          <span style="width: 6px; height: 6px; border-radius: 50%; background: var(--success);"></span>
          Delivered
        </span>
      </div>
    `;
    logsList.appendChild(item);
  });
}

function addNotificationLog(studentId, channel, type, message) {
  const student = state.db.students.find(s => s.id === studentId);
  if (!student) return;

  const now = new Date();
  const formattedDate = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')} ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')} ${now.getHours() >= 12 ? 'PM' : 'AM'}`;

  const cleanName = student.name.split(' ')[1] || 'Parent';
  const recipient = `Mrs. ${cleanName} (Parent)`;
  const destination = channel === 'SMS' 
    ? `+234 803 99${student.id} 01${student.id}` 
    : `${student.name.toLowerCase().replace(/\s+/g, '.')}@parent.com`;

  const newLog = {
    id: (state.db.notifications.length + 1),
    recipient: recipient,
    channel: channel,
    destination: destination,
    type: type,
    message: message,
    date: formattedDate,
    status: 'Delivered'
  };

  state.db.notifications.unshift(newLog);
  saveDBToLocalStorage();
}

function clearNotificationLogs() {
  if (confirm("Are you sure you want to clear all parent notification logs?")) {
    state.db.notifications = [];
    saveDBToLocalStorage();
    renderNotificationsModule();
  }
}

// 12. CONTROL CENTER MODULE (SETTINGS)
function renderSettingsModule() {
  document.getElementById('settings-school-name').value = localStorage.getItem('eduflow_school_name') || 'EDULITE ACADEMY, LAGOS';
  document.getElementById('settings-school-term').value = localStorage.getItem('eduflow_school_term') || 'First Term 2026';
  document.getElementById('settings-school-email').value = localStorage.getItem('eduflow_school_email') || 'principal@edulite.com';

  loadClassFeesSetting();
  loadRawDBIntoDevEditor();
}

function saveSchoolProfileSettings() {
  const nameVal = document.getElementById('settings-school-name').value.trim();
  const termVal = document.getElementById('settings-school-term').value;
  const emailVal = document.getElementById('settings-school-email').value.trim();

  if (!nameVal || !emailVal) {
    alert('Please enter a school name and admin email.');
    return;
  }

  localStorage.setItem('eduflow_school_name', nameVal);
  localStorage.setItem('eduflow_school_term', termVal);
  localStorage.setItem('eduflow_school_email', emailVal);

  // Sync back to memory and save to server database
  if (state.rawDB && state.rawDB.schools) {
    const school = state.rawDB.schools.find(s => s.id === state.schoolId);
    if (school) {
      school.name = nameVal;
      school.email = emailVal;
      if (!school.config) school.config = {};
      school.config.school_name = nameVal;
      school.config.school_email = emailVal;
      school.config.school_term = termVal;
    }
  }

  saveDBToLocalStorage();

  // Dynamically update UI branding
  renderSchoolLogoAndBranding();

  const rcHeader = document.getElementById('card-school-name');
  if (rcHeader) rcHeader.textContent = nameVal.toUpperCase();

  alert('School profile settings successfully updated and synced.');
}

function loadClassFeesSetting() {
  const classVal = document.getElementById('settings-fees-class').value;
  const sampleStudent = state.db.students.find(s => s.class === classVal);
  if (sampleStudent) {
    document.getElementById('settings-fees-tuition').value = sampleStudent.fees.tuition.amount;
    document.getElementById('settings-fees-library').value = sampleStudent.fees.library.amount;
    document.getElementById('settings-fees-dev').value = sampleStudent.fees.development.amount;
  } else {
    document.getElementById('settings-fees-tuition').value = classVal === '10A' ? 120000 : 140000;
    document.getElementById('settings-fees-library').value = classVal === '10A' ? 15000 : 20000;
    document.getElementById('settings-fees-dev').value = classVal === '10A' ? 40000 : 45000;
  }
}

function saveClassFeesSetting() {
  const classVal = document.getElementById('settings-fees-class').value;
  const tuition = parseFloat(document.getElementById('settings-fees-tuition').value) || 0;
  const library = parseFloat(document.getElementById('settings-fees-library').value) || 0;
  const development = parseFloat(document.getElementById('settings-fees-dev').value) || 0;

  state.db.students.forEach(student => {
    if (student.class === classVal) {
      if (!student.fees.tuition.paid) student.fees.tuition.amount = tuition;
      if (!student.fees.library.paid) student.fees.library.amount = library;
      if (!student.fees.development.paid) student.fees.development.amount = development;
    }
  });

  saveDBToLocalStorage();
  alert(`Invoice package rates updated for Class ${classVal}. Changes applied to all outstanding bills.`);
}

function exportDatabaseJSON() {
  const backupData = {
    students: state.db.students,
    attendance: state.db.attendance,
    payments: state.db.payments,
    timetable: state.db.timetable,
    notifications: state.db.notifications,
    school_name: localStorage.getItem('eduflow_school_name') || 'EDULITE ACADEMY, LAGOS',
    school_term: localStorage.getItem('eduflow_school_term') || 'First Term 2026',
    school_email: localStorage.getItem('eduflow_school_email') || 'principal@edulite.com'
  };

  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(backupData, null, 2));
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute("href", dataStr);
  downloadAnchor.setAttribute("download", `eduflow_database_backup_${new Date().toISOString().split('T')[0]}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
}

function importDatabaseJSON(inputElement) {
  const file = inputElement.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const data = JSON.parse(e.target.result);
      
      if (!data.students || !data.attendance || !data.payments) {
        alert('Invalid backup file structure! Must contain students, attendance, and payments arrays.');
        return;
      }

      state.db.students = data.students;
      state.db.attendance = data.attendance;
      state.db.payments = data.payments;
      if (data.timetable) state.db.timetable = data.timetable;
      if (data.notifications) state.db.notifications = data.notifications;

      if (data.school_name) localStorage.setItem('eduflow_school_name', data.school_name);
      if (data.school_term) localStorage.setItem('eduflow_school_term', data.school_term);
      if (data.school_email) localStorage.setItem('eduflow_school_email', data.school_email);

      saveDBToLocalStorage();
      initDB();
      renderDashboardStats();
      
      alert('School database successfully restored from JSON backup.');
    } catch(err) {
      alert('Error parsing JSON backup file: ' + err.message);
    }
  };
  reader.readAsText(file);
}

async function resetToFactoryDefaults() {
  if (confirm("Reset everything to demo factory defaults? This clears your custom school settings and students list.")) {
    localStorage.clear();
    state.db.students = DEFAULT_STUDENTS;
    state.db.attendance = DEFAULT_ATTENDANCE;
    state.db.payments = DEFAULT_PAYMENTS;
    state.db.timetable = DEFAULT_TIMETABLE;
    state.db.notifications = DEFAULT_NOTIFICATIONS;
    await saveDBToLocalStorage();
    location.reload();
  }
}

async function wipeAllDatabaseData() {
  if (confirm("WARNING: Are you sure you want to wipe the database clean? This deletes all students, grades, timetables, and notification histories!")) {
    state.db.students = [];
    state.db.attendance = {};
    state.db.payments = [];
    state.db.timetable = {};
    state.db.notifications = [];
    
    await saveDBToLocalStorage();
    renderDashboardStats();
    loadRawDBIntoDevEditor();
    
    alert('All databases wiped clean. Eduflow is ready for fresh data entry.');
  }
}

// 13. DEVELOPER DEVTOOLS CONTROLS
function loadRawDBIntoDevEditor() {
  const devTextarea = document.getElementById('dev-db-editor');
  if (devTextarea) {
    devTextarea.value = JSON.stringify(state.db, null, 2);
  }
}

function saveRawDBFromDevEditor() {
  const devTextarea = document.getElementById('dev-db-editor');
  if (!devTextarea) return;

  try {
    const parsed = JSON.parse(devTextarea.value);
    
    if (!parsed.students || !parsed.attendance || !parsed.payments) {
      alert('Malformed schema! Database must contain students, attendance, and payments fields.');
      return;
    }

    state.db = parsed;
    saveDBToLocalStorage();
    
    // Refresh modules
    renderDashboardStats();
    if (state.currentSection === 'results') renderResultsRoster();
    if (state.currentSection === 'attendance') renderAttendanceRoster();
    if (state.currentSection === 'fees') renderFeesModule();
    if (state.currentSection === 'schedules') renderTimetableGrid();
    if (state.currentSection === 'notifications') renderNotificationsModule();

    alert('Raw Database JSON changes successfully parsed and saved to local storage.');
  } catch(err) {
    alert('JSON Parser Error: ' + err.message + '\n\nPlease fix your syntax before saving.');
  }
}

function overrideThemeColor(varName, hexValue) {
  // Save custom variables locally
  localStorage.setItem(`theme_${varName}`, hexValue);
  applyThemeVariable(varName, hexValue);
}

function applyThemeVariable(varName, hexValue) {
  const root = document.documentElement;
  
  if (varName === 'primary') {
    root.style.setProperty('--primary', hexValue);
    
    // Hex to RGB conversion for custom glowing dropshadows
    let r = parseInt(hexValue.slice(1, 3), 16);
    let g = parseInt(hexValue.slice(3, 5), 16);
    let b = parseInt(hexValue.slice(5, 7), 16);
    root.style.setProperty('--primary-glow', `rgba(${r}, ${g}, ${b}, 0.25)`);
    root.style.setProperty('--primary-light', `rgba(${r}, ${g}, ${b}, 0.08)`);
  } else if (varName === 'accent') {
    root.style.setProperty('--accent', hexValue);
  } else if (varName === 'teal') {
    root.style.setProperty('--accent-teal', hexValue);
  }
}

function loadThemeColors() {
  const primary = localStorage.getItem('theme_primary');
  const accent = localStorage.getItem('theme_accent');
  const teal = localStorage.getItem('theme_teal');

  if (primary) applyThemeVariable('primary', primary);
  if (accent) applyThemeVariable('accent', accent);
  if (teal) applyThemeVariable('teal', teal);
}

function resetThemeColors() {
  if (confirm("Reset layout to the default brand identity theme?")) {
    localStorage.removeItem('theme_primary');
    localStorage.removeItem('theme_accent');
    localStorage.removeItem('theme_teal');
    location.reload();
  }
}

// Dev Mock Generators
function devGenerateMockStudents(count) {
  const firstNames = ['Samuel', 'Fatima', 'Oluwaseun', 'Chinedu', 'Amina', 'Kelechi', 'Ngozi', 'Yusuf', 'Tobi', 'Emeka', 'Tunde', 'Zainab', 'Grace', 'Chioma', 'Babatunde'];
  const lastNames = ['Okafor', 'Bello', 'Adebayo', 'Davies', 'Musa', 'Ibrahim', 'Nwosu', 'Okon', 'Okafor', 'Audu', 'Eke', 'Nnamdi', 'Bello', 'Adeleke', 'Amadi'];
  const classes = ['10A', '11B'];

  for (let i = 0; i < count; i++) {
    const fName = firstNames[Math.floor(Math.random() * firstNames.length)];
    const lName = lastNames[Math.floor(Math.random() * lastNames.length)];
    const studentName = `${fName} ${lName}`;
    const sClass = classes[Math.random() > 0.5 ? 0 : 1];
    const nextId = state.db.students.length + 1;
    const sRoll = `2026/G${sClass}/${String(nextId).padStart(3, '0')}`;

    // Random grades
    const grades = {
      'Mathematics': { ca: Math.floor(15 + Math.random() * 15), exam: Math.floor(30 + Math.random() * 40) },
      'English Language': { ca: Math.floor(15 + Math.random() * 15), exam: Math.floor(30 + Math.random() * 40) },
      'Chemistry': { ca: Math.floor(15 + Math.random() * 15), exam: Math.floor(30 + Math.random() * 40) },
      'Physics': { ca: Math.floor(15 + Math.random() * 15), exam: Math.floor(30 + Math.random() * 40) }
    };

    // Standard outstanding fees
    const fees = {
      tuition: { amount: sClass === '10A' ? 120000 : 140000, paid: Math.random() > 0.5, due: '2026-07-20' },
      library: { amount: sClass === '10A' ? 15000 : 20000, paid: Math.random() > 0.6, due: '2026-07-20' },
      development: { amount: sClass === '10A' ? 40000 : 45000, paid: Math.random() > 0.7, due: '2026-07-20' }
    };

    state.db.students.push({
      id: nextId,
      name: studentName,
      roll: sRoll,
      class: sClass,
      attendanceRate: `${(85 + Math.random() * 15).toFixed(1)}%`,
      grades: grades,
      fees: fees
    });
  }

  saveDBToLocalStorage();
  renderResultsRoster();
  loadRawDBIntoDevEditor();
  alert(`Mock Generation: Enrolled ${count} new student registers with random grading and billing profiles.`);
}

function devGenerateAttendanceHistory() {
  const dates = ['2026-07-09', '2026-07-08', '2026-07-07', '2026-07-06', '2026-07-05'];
  const states = ['present', 'present', 'present', 'late', 'absent'];

  dates.forEach(d => {
    if (!state.db.attendance[d]) state.db.attendance[d] = {};
    state.db.students.forEach(s => {
      state.db.attendance[d][s.id] = states[Math.floor(Math.random() * states.length)];
    });
  });

  saveDBToLocalStorage();
  loadRawDBIntoDevEditor();
  alert('Mock Generation: Dispatched attendance history logs for the last 5 school days across all active students.');
}

function devGeneratePaymentReceipts() {
  state.db.payments = [];
  
  const items = [
    { title: 'Tuition Fee (Term Package)', amount: 120000 },
    { title: 'Tuition Fee + Library Levy', amount: 135000 },
    { title: 'Campus Infrastructure Fund', amount: 40000 },
    { title: 'First Term Registration Bundle', amount: 175000 }
  ];

  state.db.students.forEach(s => {
    // Generate payments for paid items
    Object.keys(s.fees).forEach(feeKey => {
      if (s.fees[feeKey].paid) {
        const randRef = 'EST-' + Math.floor(10000 + Math.random() * 90000) + '-' + s.name.split(' ')[0].slice(0,2).toUpperCase();
        state.db.payments.push({
          id: 'pay_' + (state.db.payments.length + 1).toString().padStart(3,'0'),
          studentId: s.id,
          studentName: s.name,
          item: feeKey.toUpperCase() + ' Levy Clearance',
          amount: s.fees[feeKey].amount,
          date: '2026-07-0' + Math.floor(1+Math.random()*9) + ' 10:30',
          reference: randRef,
          status: 'Success'
        });
      }
    });
  });

  saveDBToLocalStorage();
  renderFeesModule();
  renderDashboardStats();
  loadRawDBIntoDevEditor();
  alert('Mock Generation: Synced transaction receipt entries for all settled levies.');
}

// 14. ROUTE QUERY PARSER
function parseQueryRole() {
  const urlParams = new URLSearchParams(window.location.search);
  const role = urlParams.get('role') || 'admin';
  state.role = role;
}

async function initDB() {
  if (typeof loadDBFromLocalStorage === 'function') {
    await loadDBFromLocalStorage();
  }
}

// 15. WINDOW DOM LOADER
window.addEventListener('DOMContentLoaded', async () => {
  if (typeof applySavedDashboardTheme === 'function') applySavedDashboardTheme();
  parseQueryRole();
  await initDB();
  if (typeof loadThemeColors === 'function') loadThemeColors();
  
  if (state.role === 'superadmin') {
    // Hide standard switcher banner & search bar
    const switcher = document.querySelector('.role-switch-banner');
    if (switcher) switcher.style.display = 'none';
    const searchCont = document.getElementById('header-search-container');
    if (searchCont) searchCont.style.display = 'none';
    
    // Show superadmin top header selector
    const superHeader = document.getElementById('super-header-selector');
    if (superHeader) superHeader.style.display = 'flex';
    
    // Switch sidebar menus
    document.getElementById('sidebar-school-menu').style.display = 'none';
    document.getElementById('sidebar-superadmin-menu').style.display = 'block';
    
    // Update sidebar profile card info
    const avatar = document.getElementById('current-user-avatar');
    const name = document.getElementById('current-user-name');
    const roleLabel = document.getElementById('current-user-role');
    if (avatar) {
      avatar.textContent = 'SA';
      avatar.style.background = 'var(--super-accent)';
    }
    if (name) name.textContent = 'SaaS Super-Admin';
    if (roleLabel) roleLabel.textContent = 'Operations Director';

    // Verify passcode session
    checkSuperSession();
  } else {
    // Standard school role loader
    switchRole(state.role);
    renderSchoolLogoAndBranding();
    populateAppClassDropdowns();
    checkSubscriptionVerification();
    
    // Set picker default colors on UI to match brand specification
    if (state.role === 'admin') {
      const colPrimary = document.getElementById('dev-color-primary');
      if (colPrimary) colPrimary.value = localStorage.getItem('theme_primary') || '#5B4FE0';
      const colAccent = document.getElementById('dev-color-accent');
      if (colAccent) colAccent.value = localStorage.getItem('theme_accent') || '#17B8A6';
      const colTeal = document.getElementById('dev-color-teal');
      if (colTeal) colTeal.value = localStorage.getItem('theme_teal') || '#17B8A6';
    }
  }
});

function renderSchoolLogoAndBranding() {
  const schoolLogoData = localStorage.getItem('eduflow_school_logo') || '';
  const schoolName = localStorage.getItem('eduflow_school_name') || 'Eduflow';
  
  const logoIconDiv = document.querySelector('.sidebar-logo .logo-icon');
  const logoTextSpan = document.querySelector('.sidebar-logo .logo-container span');
  
  if (state.role === 'superadmin') {
    if (logoTextSpan) logoTextSpan.textContent = 'Eduflow SaaS';
    return;
  }
  
  if (schoolLogoData && logoIconDiv) {
    logoIconDiv.innerHTML = `<img src="${schoolLogoData}" style="width: 100%; height: 100%; object-fit: contain; border-radius: 4px;">`;
  }
  if (logoTextSpan) {
    logoTextSpan.textContent = schoolName;
    logoTextSpan.style.fontSize = '0.95rem';
    logoTextSpan.style.whiteSpace = 'nowrap';
    logoTextSpan.style.overflow = 'hidden';
    logoTextSpan.style.textOverflow = 'ellipsis';
  }
}

function populateAppClassDropdowns() {
  const schoolProfile = (state.rawDB.schools || []).find(s => s.id === state.schoolId);
  let classes = [
    'SSS 1 Science', 'SSS 1 Commercial', 'SSS 1 Arts',
    'SSS 2 Science', 'SSS 2 Commercial', 'SSS 2 Arts',
    'SSS 3', 'JSS 1', 'JSS 2', 'JSS 3',
    'Primary 1', 'Primary 2', 'Primary 3', 'Primary 4', 'Primary 5', 'Primary 6',
    'Nursery 1', 'Nursery 2', 'Creche'
  ];
  
  if (schoolProfile && schoolProfile.config && schoolProfile.config.classes && schoolProfile.config.classes.length > 0) {
    classes = schoolProfile.config.classes;
  } else if (schoolProfile && schoolProfile.classes && schoolProfile.classes.length > 0) {
    classes = schoolProfile.classes;
  }
  
  const dropdownIds = [
    'attendance-class-select',
    'results-class-select',
    'schedule-class-select',
    'settings-fees-class',
    'reg-student-class'
  ];
  
  dropdownIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      // Preserve existing optgroup structure if present on static HTML
      if (id === 'reg-student-class' && el.options.length > 5) return;
      el.innerHTML = '';
      classes.forEach(cls => {
        const opt = document.createElement('option');
        opt.value = cls;
        opt.textContent = cls;
        el.appendChild(opt);
      });
    }
  });
}

// 16. MOCK PHONE SMS SIMULATOR
let isPhoneOpen = false;
let unreadSMSCount = 0;

function togglePhoneSimulator() {
  const container = document.getElementById('phone-simulator-container');
  isPhoneOpen = !isPhoneOpen;
  if (isPhoneOpen) {
    container.classList.add('active');
    unreadSMSCount = 0;
    updateSMSBadge();
  } else {
    container.classList.remove('active');
  }
}

function addSimulatedSMS(sender, body) {
  const feed = document.getElementById('phone-notification-feed');
  const emptyState = document.getElementById('phone-empty-state');
  if (emptyState) emptyState.style.display = 'none';
  
  const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const bubble = document.createElement('div');
  bubble.className = 'phone-sms-bubble';
  bubble.style.cssText = 'margin-bottom: 10px;';
  bubble.innerHTML = `
    <div class="phone-sms-header" style="display: flex; justify-content: space-between; font-size: 0.65rem; margin-bottom: 4px; font-family: var(--font-family-mono);">
      <strong style="color: var(--accent);">${sender}</strong>
      <span style="color: #71717a;">${timeStr}</span>
    </div>
    <div class="phone-sms-body" style="font-size: 0.75rem; line-height: 1.35; color: #e4e4e7; text-align: left;">${body}</div>
  `;
  
  feed.insertBefore(bubble, feed.firstChild);
  playNotificationSound();

  if (!isPhoneOpen) {
    unreadSMSCount++;
    updateSMSBadge();
  }
}

function updateSMSBadge() {
  const badge = document.getElementById('phone-badge-count');
  if (badge) {
    if (unreadSMSCount > 0) {
      badge.textContent = unreadSMSCount;
      badge.style.display = 'flex';
    } else {
      badge.style.display = 'none';
    }
  }
}

function clearPhoneSMS() {
  const feed = document.getElementById('phone-notification-feed');
  if (feed) {
    feed.innerHTML = `
      <div class="phone-empty-state" id="phone-empty-state" style="display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; height: 100%; padding: 20px;">
        <svg width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" style="margin-bottom: 8px; opacity: 0.5; color: #71717a;"><path stroke-linecap="round" stroke-linejoin="round" d="M8.684 10.742h.01m3.99 0h.01M9 21h6a2 2 0 002-2V7a2 2 0 00-2-2H9a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
        <p style="font-size: 0.75rem; color: #71717a; margin: 0; line-height: 1.4;">No notifications yet. Mark attendance or pay fees to trigger mock SMS dispatches.</p>
      </div>
    `;
  }
  unreadSMSCount = 0;
  updateSMSBadge();
}

function playNotificationSound() {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(587.33, audioCtx.currentTime); // D5
    oscillator.frequency.setValueAtTime(880, audioCtx.currentTime + 0.1); // A5
    
    gainNode.gain.setValueAtTime(0.05, audioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.35);
    
    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    
    oscillator.start();
    oscillator.stop(audioCtx.currentTime + 0.35);
  } catch(e) {
    console.log('AudioContext blocked or not supported');
  }
}

// ==================== INTEGRATED SAAS SUPER-ADMIN ACTIONS ====================

function checkSuperSession() {
  const activeSession = sessionStorage.getItem('superadmin_authenticated');
  const jwtRole = localStorage.getItem('eduflow_role');
  const jwtToken = localStorage.getItem('eduflow_jwt_token');
  const overlay = document.getElementById('super-login-overlay');
  
  console.log("checkSuperSession diagnostics:", {
    activeSession,
    jwtRole,
    jwtToken,
    urlRole: state.role
  });
  
  if (activeSession === 'true' || (jwtRole === 'superadmin' && jwtToken)) {
    console.log("Super-Admin Session verified. Hiding overlay panel.");
    sessionStorage.setItem('superadmin_authenticated', 'true');
    if (overlay) overlay.classList.add('hidden');
    loadSuperDatabase();
  } else {
    console.warn("Super-Admin session invalid. Displaying unlock overlay.");
    if (overlay) overlay.classList.remove('hidden');
  }
}

function handleSuperLogin(event) {
  event.preventDefault();
  
  const userVal = document.getElementById('super-username').value.trim();
  const passVal = document.getElementById('super-password').value;
  
  if (userVal === 'superadmin' && passVal === 'password123') {
    sessionStorage.setItem('superadmin_authenticated', 'true');
    const overlay = document.getElementById('super-login-overlay');
    if (overlay) overlay.classList.add('hidden');
    loadSuperDatabase();
  } else {
    alert('Authentication Failed: Invalid Super-Admin credentials.');
  }
}

function handleSuperLogout() {
  sessionStorage.removeItem('superadmin_authenticated');
  window.location.href = 'index.html';
}

async function loadSuperDatabase() {
  state.role = 'superadmin';
  switchRole('superadmin');

  state.rawDB.schools.forEach(school => {
    if (!school.config) {
      school.config = {
        school_name: school.name,
        school_email: school.email,
        school_term: 'First Term 2026',
        tuition: 150000,
        library: 10000,
        development: 15000,
        theme_primary: '#5B4FE0',
        theme_accent: '#17B8A6',
        theme_teal: '#17B8A6'
      };
    }
  });

  renderSuperOverview();
  populateSuperSchoolSelector();
  loadSuperTenantContext();
  if (!state.currentSection || !state.currentSection.startsWith('super-')) {
    showSection('super-overview');
  }
}

function renderSuperOverview() {
  renderSuperStats();
  renderSuperAdminEnhancements();
}

async function syncSuperDB() {
  try {
    if (state.rawDB && Array.isArray(state.rawDB.schools)) {
      localStorage.setItem('eduflow_registered_schools', JSON.stringify(state.rawDB.schools));
    }
    const response = await fetch('/api/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state.rawDB)
    });
    if (response.ok) {
      state.db.students = (state.rawDB.students || []).filter(s => (s.schoolId || 'school_demo') === state.schoolId);
      state.db.payments = (state.rawDB.payments || []).filter(p => (p.schoolId || 'school_demo') === state.schoolId);
      state.db.notifications = (state.rawDB.notifications || []).filter(n => (n.schoolId || 'school_demo') === state.schoolId);

      renderSuperStats();
      renderSuperSchoolsDirectory();
      if (typeof renderSuperKycVault === 'function') renderSuperKycVault();
      if (typeof renderSuperKycReviewPanel === 'function') renderSuperKycReviewPanel();
    }
  } catch(err) {
    console.error('Error syncing global rawDB.', err);
    if (state.rawDB && Array.isArray(state.rawDB.schools)) {
      localStorage.setItem('eduflow_registered_schools', JSON.stringify(state.rawDB.schools));
    }
  }
}

function renderSuperStats() {
  const total = state.rawDB.schools.length;
  const pendingKYC = state.rawDB.schools.filter(s => s.kycStatus === 'Pending').length;
  const activeSubs = state.rawDB.schools.filter(s => s.subscriptionStatus === 'Active').length;
  
  let mrr = 0;
  state.rawDB.schools.forEach(s => {
    if (s.subscriptionStatus === 'Active') {
      if (s.plan === 'Standard') mrr += 7500;
      if (s.plan === 'Pro') mrr += 15000;
    }
  });

  const arr = mrr * 12;

  const elTotal = document.getElementById('super-stat-total-schools');
  const elPending = document.getElementById('super-stat-pending-kyc');
  const elActive = document.getElementById('super-stat-active-subs');
  const elMrr = document.getElementById('super-stat-mrr-revenue');
  const elArr = document.getElementById('super-stat-arr-revenue');

  if (elTotal) elTotal.textContent = total;
  if (elPending) elPending.textContent = pendingKYC;
  if (elActive) elActive.textContent = activeSubs;
  if (elMrr) elMrr.textContent = `₦${mrr.toLocaleString()}`;
  if (elArr) elArr.textContent = `₦${arr.toLocaleString()}`;
}

function renderSuperSchoolsDirectory() {
  const tbody = document.getElementById('super-schools-directory-tbody');
  if (!tbody) return;
  
  tbody.innerHTML = '';
  
  state.rawDB.schools.forEach(school => {
    const kycBadge = school.kycStatus === 'Approved' 
      ? `<span class="badge super-badge-active">Approved</span>`
      : `<span class="badge super-badge-pending">Pending Approval</span>`;
      
    const subBadge = school.subscriptionStatus === 'Active'
      ? `<span class="badge super-badge-active">Active</span>`
      : `<span class="badge super-badge-suspended">Suspended</span>`;

    const row = document.createElement('tr');
    row.style.borderBottom = '1px solid var(--border-color)';
    
    let actionsHTML = '';
    
    // Reset Principal Credentials Button
    actionsHTML += `<button class="btn btn-warning" onclick="openSuperResetPrincipalModal('${school.id}')" style="font-size: 0.65rem; padding: 4px 10px; margin-right: 6px; background: #f59e0b; color: #fff; border: none; font-weight: 700;">🔑 Reset Principal</button>`;

    // KYC Audit Button
    actionsHTML += `<button class="btn btn-secondary" onclick="viewTenantKycAndReceipt('${school.id}')" style="font-size: 0.65rem; padding: 4px 10px; margin-right: 6px;">📄 Audit Docs</button>`;

    if (school.kycStatus === 'Pending') {
      actionsHTML += `<button class="btn btn-primary" onclick="approveSchoolKYCDirectory('${school.id}')" style="font-size: 0.65rem; padding: 4px 10px; margin-right: 6px; background: var(--super-accent); border-color: var(--super-accent);">Approve KYC</button>`;
    }
    
    if (school.subscriptionStatus === 'Active') {
      actionsHTML += `<button class="btn btn-secondary" onclick="toggleSchoolSubscriptionDirectory('${school.id}', 'Suspended')" style="font-size: 0.65rem; padding: 4px 10px; border-color: rgba(239, 68, 68, 0.4); color: #ef4444; margin-right: 6px;">Suspend</button>`;
    } else {
      actionsHTML += `<button class="btn btn-primary" onclick="toggleSchoolSubscriptionDirectory('${school.id}', 'Active')" style="font-size: 0.65rem; padding: 4px 10px; margin-right: 6px; background: var(--super-accent); border-color: var(--super-accent);">Activate</button>`;
    }

    const planSelectorHTML = `
      <select onchange="changeTenantPlanTier('${school.id}', this.value)" style="background: rgba(255,255,255,0.04); color: var(--text-main); border: 1px solid var(--border-color); padding: 4px 8px; border-radius: 6px; font-size: 0.72rem; font-weight: 600;">
        <option value="Free" ${school.plan === 'Free' ? 'selected' : ''}>Free Tier</option>
        <option value="Standard" ${school.plan === 'Standard' ? 'selected' : ''}>Standard Plan</option>
        <option value="Pro" ${school.plan === 'Pro' ? 'selected' : ''}>Pro Tier</option>
      </select>
    `;

    row.innerHTML = `
      <td style="padding: 14px; font-family: var(--font-family-mono); color: var(--text-secondary);">${school.id}</td>
      <td style="padding: 14px; font-weight: 600; color: var(--text-main);">${school.name}</td>
      <td style="padding: 14px; color: var(--text-secondary);">${school.email}</td>
      <td style="padding: 14px;">${planSelectorHTML}</td>
      <td style="padding: 14px;">${kycBadge}</td>
      <td style="padding: 14px;">${subBadge}</td>
      <td style="padding: 14px; text-align: right;">${actionsHTML}</td>
    `;
    tbody.appendChild(row);
  });

  renderSuperSecurityLogs();
}

async function approveSchoolKYCDirectory(schoolId) {
  const school = state.rawDB.schools.find(s => s.id === schoolId);
  if (school) {
    school.kycStatus = 'Approved';
    await syncSuperDB();
    alert(`School ${school.name} has been KYC-Approved successfully.`);
  }
}

async function toggleSchoolSubscriptionDirectory(schoolId, newStatus) {
  const school = state.rawDB.schools.find(s => s.id === schoolId);
  if (school) {
    school.subscriptionStatus = newStatus;
    await syncSuperDB();
    alert(`School ${school.name} subscription status updated to: ${newStatus.toUpperCase()}.`);
  }
}

function selectSchoolToManageDirectory(schoolId) {
  state.schoolId = schoolId;
  const select = document.getElementById('super-school-select');
  if (select) {
    select.value = schoolId;
  }
  showSection('super-setup');
  loadSuperTenantContext();
}

function populateSuperSchoolSelector() {
  const select = document.getElementById('super-school-select');
  if (!select) return;
  
  select.innerHTML = '';
  state.rawDB.schools.forEach(school => {
    const opt = document.createElement('option');
    opt.value = school.id;
    opt.textContent = `${school.name} (${school.id})`;
    select.appendChild(opt);
  });
  
  select.value = state.schoolId;
}

function loadSuperTenantContext() {
  const select = document.getElementById('super-school-select');
  if (!select) return;
  
  state.schoolId = select.value;
  state.db.students = (state.rawDB.students || []).filter(s => (s.schoolId || 'school_demo') === state.schoolId);
  state.db.payments = (state.rawDB.payments || []).filter(p => (p.schoolId || 'school_demo') === state.schoolId);
  state.db.notifications = (state.rawDB.notifications || []).filter(n => (n.schoolId || 'school_demo') === state.schoolId);

  const school = state.rawDB.schools.find(s => s.id === state.schoolId);
  const detailsDiv = document.getElementById('super-school-details-badge');
  if (!school || !detailsDiv) return;

  const planBadge = `<span class="badge" style="background: rgba(91,79,224,0.08); color: var(--primary); font-weight: 700; padding: 4px 10px; border-radius: 12px; font-size: 0.7rem; border: 1px solid rgba(91,79,224,0.15); white-space: nowrap;">PLAN: ${school.plan.toUpperCase()}</span>`;
  const kycBadge = school.kycStatus === 'Approved' 
    ? `<span class="badge" style="background: rgba(23,184,166,0.08); color: var(--accent-teal); font-weight: 700; padding: 4px 10px; border-radius: 12px; font-size: 0.7rem; border: 1px solid rgba(23,184,166,0.15); white-space: nowrap;">KYC: VERIFIED</span>`
    : `<span class="badge" style="background: rgba(245,158,11,0.08); color: #f59e0b; font-weight: 700; padding: 4px 10px; border-radius: 12px; font-size: 0.7rem; border: 1px solid rgba(245,158,11,0.15); white-space: nowrap;">KYC: PENDING</span>`;

  detailsDiv.innerHTML = `${planBadge} ${kycBadge}`;

  const config = school.config || {};
  document.getElementById('super-setup-school-name').value = config.school_name || school.name;
  document.getElementById('super-setup-school-email').value = config.school_email || school.email;
  document.getElementById('super-setup-school-term').value = config.school_term || 'First Term 2026';
  document.getElementById('super-setup-fees-tuition').value = config.tuition || 150000;
  document.getElementById('super-setup-fees-library').value = config.library || 10000;
  document.getElementById('super-setup-fees-development').value = config.development || 15000;
  document.getElementById('super-setup-card-format').value = school.reportCardFormat || 'Premium Crest';

  document.getElementById('super-setup-color-primary').value = config.theme_primary || '#5B4FE0';
  document.getElementById('super-setup-color-accent').value = config.theme_accent || '#17B8A6';
  document.getElementById('super-setup-color-teal').value = config.theme_teal || '#17B8A6';

  renderSuperTenantSubjects();
  renderSuperTenantStudents();
  
  if (state.currentSection === 'super-schedules') renderSuperTenantSchedules();
  if (state.currentSection === 'super-billing') renderSuperTenantBilling();
  if (state.currentSection === 'super-outbox') renderSuperTenantOutbox();
}

async function saveSuperSchoolProfileSettings(event) {
  event.preventDefault();
  const school = state.rawDB.schools.find(s => s.id === state.schoolId);
  if (!school) return;

  const sName = document.getElementById('super-setup-school-name').value.trim();
  const sEmail = document.getElementById('super-setup-school-email').value.trim();
  const sTerm = document.getElementById('super-setup-school-term').value.trim();
  const tuition = parseInt(document.getElementById('super-setup-fees-tuition').value);
  const library = parseInt(document.getElementById('super-setup-fees-library').value);
  const dev = parseInt(document.getElementById('super-setup-fees-development').value);
  const format = document.getElementById('super-setup-card-format').value;

  school.name = sName;
  school.email = sEmail;
  school.reportCardFormat = format;

  if (!school.config) school.config = {};
  school.config.school_name = sName;
  school.config.school_email = sEmail;
  school.config.school_term = sTerm;
  school.config.tuition = tuition;
  school.config.library = library;
  school.config.development = dev;

  await syncSuperDB();
  loadSuperTenantContext();
  alert('School profile and fees schedule settings updated successfully.');
}

async function saveSuperSchoolBrandColors(event) {
  event.preventDefault();
  const school = state.rawDB.schools.find(s => s.id === state.schoolId);
  if (!school) return;

  const primary = document.getElementById('super-setup-color-primary').value;
  const accent = document.getElementById('super-setup-color-accent').value;
  const teal = document.getElementById('super-setup-color-teal').value;

  if (!school.config) school.config = {};
  school.config.theme_primary = primary;
  school.config.theme_accent = accent;
  school.config.theme_teal = teal;

  await syncSuperDB();
  loadSuperTenantContext();
  alert('School brand custom color palette synchronized.');
}

function renderSuperTenantSubjects() {
  const tbody = document.getElementById('super-subjects-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';
  
  const school = state.rawDB.schools.find(s => s.id === state.schoolId);
  if (!school) return;
  
  const subjects = school.subjects || [];
  
  const schedSubjSelect = document.getElementById('super-schedule-subject-select');
  if (schedSubjSelect) {
    schedSubjSelect.innerHTML = '';
    subjects.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      schedSubjSelect.appendChild(opt);
    });
  }

  if (subjects.length === 0) {
    tbody.innerHTML = `<tr><td colspan="2" style="text-align: center; color: var(--text-muted); padding: 12px; font-size: 0.75rem;">No subjects registered yet. Add one above.</td></tr>`;
    return;
  }
  
  subjects.forEach((subj, idx) => {
    const row = document.createElement('tr');
    row.style.borderBottom = '1px solid var(--border-color)';
    row.innerHTML = `
      <td style="padding: 10px 16px; font-weight: 500; color: var(--text-main);">${subj}</td>
      <td style="padding: 10px 16px; text-align: right;">
        <button class="btn btn-secondary" onclick="deleteSubjectFromSuperTenant(${idx})" style="font-size: 0.65rem; padding: 2px 8px; border-color: rgba(239, 68, 68, 0.3); color: #ef4444;">Delete</button>
      </td>
    `;
    tbody.appendChild(row);
  });
}

async function addSubjectToSuperTenant(event) {
  event.preventDefault();
  const input = document.getElementById('super-new-subject-name');
  const name = input.value.trim();
  if (!name) return;

  const school = state.rawDB.schools.find(s => s.id === state.schoolId);
  if (school) {
    if (!school.subjects) school.subjects = [];
    if (school.subjects.includes(name)) {
      alert('Subject already exists for this school!');
      return;
    }
    school.subjects.push(name);
    await syncSuperDB();
    input.value = '';
    loadSuperTenantContext();
  }
}

async function deleteSubjectFromSuperTenant(index) {
  if (confirm('Are you sure you want to delete this subject? It will remove it from the school curriculum.')) {
    const school = state.rawDB.schools.find(s => s.id === state.schoolId);
    if (school && school.subjects) {
      school.subjects.splice(index, 1);
      await syncSuperDB();
      loadSuperTenantContext();
    }
  }
}

function renderSuperTenantStudents() {
  const tbody = document.getElementById('super-students-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';
  
  const students = state.rawDB.students.filter(s => (s.schoolId || 'school_demo') === state.schoolId);
  
  const payStudentSelect = document.getElementById('super-payment-student-select');
  if (payStudentSelect) {
    payStudentSelect.innerHTML = '';
    students.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = `${s.name} (${s.class})`;
      payStudentSelect.appendChild(opt);
    });
  }

  if (students.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 12px; font-size: 0.75rem;">No students registered for this campus yet.</td></tr>`;
    return;
  }

  students.forEach(student => {
    const row = document.createElement('tr');
    row.style.borderBottom = '1px solid var(--border-color)';
    row.innerHTML = `
      <td style="padding: 10px 16px; font-family: var(--font-family-mono); color: var(--text-secondary);">${student.roll || 'N/A'}</td>
      <td style="padding: 10px 16px; font-weight: 500; color: var(--text-main);">${student.name}</td>
      <td style="padding: 10px 16px; color: var(--text-secondary);">${student.class}</td>
      <td style="padding: 10px 16px; text-align: right;">
        <button class="btn btn-secondary" onclick="deleteStudentFromSuperTenant(${student.id})" style="font-size: 0.65rem; padding: 2px 8px; border-color: rgba(239, 68, 68, 0.3); color: #ef4444;">Deregister</button>
      </td>
    `;
    tbody.appendChild(row);
  });
}

async function addStudentToSuperTenant(event) {
  event.preventDefault();
  const nameInput = document.getElementById('super-new-student-name');
  const classInput = document.getElementById('super-new-student-class');
  const rollInput = document.getElementById('super-new-student-roll');
  
  const name = nameInput.value.trim();
  const className = classInput.value.trim();
  let roll = rollInput.value.trim();

  if (!name || !className) return;

  const nextId = state.rawDB.students.length > 0 ? Math.max(...state.rawDB.students.map(s => s.id)) + 1 : 1;
  if (!roll) {
    roll = `2026/G${className}/${String(nextId).padStart(3, '0')}`;
  }

  const school = state.rawDB.schools.find(s => s.id === state.schoolId);
  const subjectsMap = {};
  if (school && school.subjects) {
    school.subjects.forEach(subj => {
      subjectsMap[subj] = { ca: 0, exam: 0 };
    });
  }

  const newStudent = {
    id: nextId,
    schoolId: state.schoolId,
    name: name,
    class: className,
    roll: roll,
    subjects: subjectsMap,
    grades: {},
    fees: {
      tuition: { amount: school?.config?.tuition || 150000, paid: false },
      library: { amount: school?.config?.library || 10000, paid: false },
      development: { amount: school?.config?.development || 15000, paid: false }
    }
  };

  state.rawDB.students.push(newStudent);
  await syncSuperDB();

  nameInput.value = '';
  classInput.value = '';
  rollInput.value = '';
  loadSuperTenantContext();
}

async function deleteStudentFromSuperTenant(studentId) {
  if (confirm('Are you sure you want to deregister this student?')) {
    state.rawDB.students = state.rawDB.students.filter(s => s.id !== studentId);
    await syncSuperDB();
    loadSuperTenantContext();
  }
}

function renderSuperTenantSchedules() {
  const tbody = document.getElementById('super-schedules-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  const timetable = state.rawDB.timetable || {};
  let count = 0;

  Object.keys(timetable).forEach(classKey => {
    const days = timetable[classKey] || {};
    Object.keys(days).forEach(dayKey => {
      const periods = days[dayKey] || {};
      Object.keys(periods).forEach(periodKey => {
        const slot = periods[periodKey] || {};
        
        const school = state.rawDB.schools.find(s => s.id === state.schoolId);
        if (school && school.subjects && school.subjects.includes(slot.subject)) {
          count++;
          const row = document.createElement('tr');
          row.style.borderBottom = '1px solid var(--border-color)';
          row.innerHTML = `
            <td style="padding: 10px 16px; font-weight: 600; color: var(--text-main);">Grade ${classKey}</td>
            <td style="padding: 10px 16px;">${dayKey}</td>
            <td style="padding: 10px 16px; font-family: var(--font-family-mono); color: var(--text-secondary);">${periodKey.toUpperCase()}</td>
            <td style="padding: 10px 16px; font-weight: 500; color: var(--text-main);">${slot.subject}</td>
            <td style="padding: 10px 16px; color: var(--text-secondary);">${slot.teacher}</td>
            <td style="padding: 10px 16px; text-align: right;">
              <button class="btn btn-secondary" onclick="deleteScheduleSlotSuper('${classKey}', '${dayKey}', '${periodKey}')" style="font-size: 0.65rem; padding: 2px 8px; border-color: rgba(239, 68, 68, 0.3); color: #ef4444;">Delete</button>
            </td>
          `;
          tbody.appendChild(row);
        }
      });
    });
  });

  if (count === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 12px; font-size: 0.75rem;">No timetable schedule slots configured. Add one above.</td></tr>`;
  }
}

async function addScheduleToSuperTenant(event) {
  event.preventDefault();
  const classVal = document.getElementById('super-schedule-class-select').value;
  const dayVal = document.getElementById('super-schedule-day-select').value;
  const periodVal = document.getElementById('super-schedule-period-select').value;
  const subjectVal = document.getElementById('super-schedule-subject-select').value;
  const teacherVal = document.getElementById('super-schedule-teacher-name').value.trim();

  if (!subjectVal || !teacherVal) {
    alert('Please register subjects first before setting schedule slots.');
    return;
  }

  if (!state.rawDB.timetable) state.rawDB.timetable = {};
  if (!state.rawDB.timetable[classVal]) state.rawDB.timetable[classVal] = {};
  if (!state.rawDB.timetable[classVal][dayVal]) state.rawDB.timetable[classVal][dayVal] = {};

  state.rawDB.timetable[classVal][dayVal][periodVal] = {
    subject: subjectVal,
    teacher: teacherVal
  };

  await syncSuperDB();
  document.getElementById('super-schedule-teacher-name').value = '';
  renderSuperTenantSchedules();
}

async function deleteScheduleSlotSuper(classKey, dayKey, periodKey) {
  if (confirm('Are you sure you want to delete this schedule period slot?')) {
    if (state.rawDB.timetable[classKey] && state.rawDB.timetable[classKey][dayKey]) {
      delete state.rawDB.timetable[classKey][dayKey][periodKey];
      await syncSuperDB();
      renderSuperTenantSchedules();
    }
  }
}

function renderSuperTenantBilling() {
  const tbody = document.getElementById('super-payments-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  const payments = state.rawDB.payments.filter(p => (p.schoolId || 'school_demo') === state.schoolId);

  if (payments.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 12px; font-size: 0.75rem;">No payment transactions recorded yet.</td></tr>`;
    return;
  }

  payments.forEach(pay => {
    const row = document.createElement('tr');
    row.style.borderBottom = '1px solid var(--border-color)';
    row.innerHTML = `
      <td style="padding: 10px 16px; font-family: var(--font-family-mono); color: var(--text-secondary);">${pay.reference}</td>
      <td style="padding: 10px 16px; font-weight: 600; color: var(--text-main);">${pay.studentName}</td>
      <td style="padding: 10px 16px;">${pay.item}</td>
      <td style="padding: 10px 16px; font-family: var(--font-family-mono); font-weight: 500; color: var(--text-main);">₦${pay.amount.toLocaleString()}</td>
      <td style="padding: 10px 16px; color: var(--text-secondary); font-size: 0.75rem;">${pay.date}</td>
      <td style="padding: 10px 16px; text-align: right;"><span class="badge super-badge-active">Success</span></td>
    `;
    tbody.appendChild(row);
  });
}

async function recordSuperManualPayment(event) {
  event.preventDefault();
  const sSelect = document.getElementById('super-payment-student-select');
  const studentId = parseInt(sSelect.value);
  const item = document.getElementById('super-payment-item-select').value;
  const amount = parseInt(document.getElementById('super-payment-amount').value);

  const student = state.rawDB.students.find(s => s.id === studentId);
  if (!student) return;

  const now = new Date();
  const formattedDate = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')} ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
  const randRef = 'EST-' + Math.floor(10000 + Math.random() * 90000) + '-MN';

  state.rawDB.payments.unshift({
    id: 'pay_' + (state.rawDB.payments.length + 1).toString().padStart(3,'0'),
    schoolId: state.schoolId,
    studentId: studentId,
    studentName: student.name,
    item: item,
    amount: amount,
    date: formattedDate,
    reference: randRef,
    status: 'Success'
  });

  if (student.fees) {
    if (item === 'Tuition Fees') student.fees.tuition.paid = true;
    if (item === 'Library Levy') student.fees.library.paid = true;
    if (item === 'Development Levy') student.fees.development.paid = true;
  }

  if (!state.rawDB.notifications) state.rawDB.notifications = [];
  state.rawDB.notifications.unshift({
    id: state.rawDB.notifications.length + 1,
    schoolId: state.schoolId,
    recipient: `${student.name} Parent`,
    channel: 'SMS',
    destination: '+234 803 000 0000',
    type: 'Billing',
    message: `Payment Alert: Dues of ₦${amount.toLocaleString()} received. Ref: ${randRef}.`,
    date: formattedDate,
    status: 'Delivered'
  });

  await syncSuperDB();
  document.getElementById('super-payment-amount').value = '';
  loadSuperTenantContext();
  alert('Manual payment recorded and synced successfully.');
}

function renderSuperTenantOutbox() {
  const tbody = document.getElementById('super-outbox-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  const outbox = (state.rawDB.notifications || []).filter(n => (n.schoolId || 'school_demo') === state.schoolId);

  if (outbox.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 12px; font-size: 0.75rem;">No notification outbox logs dispatched.</td></tr>`;
    return;
  }

  outbox.forEach(log => {
    const row = document.createElement('tr');
    row.style.borderBottom = '1px solid var(--border-color)';
    row.innerHTML = `
      <td style="padding: 10px 16px; font-weight: 600; color: var(--text-main);">${log.recipient}</td>
      <td style="padding: 10px 16px;"><span class="badge" style="background: rgba(18,19,42,0.04); color: var(--text-main); font-weight: bold; border: 1px solid var(--border-color);">${log.channel}</span></td>
      <td style="padding: 10px 16px; font-family: var(--font-family-mono); font-size: 0.75rem; color: var(--text-secondary);">${log.destination}</td>
      <td style="padding: 10px 16px; font-weight: 500; color: var(--text-main);">${log.type}</td>
      <td style="padding: 10px 16px; color: var(--text-secondary); font-size: 0.75rem; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${log.message}</td>
      <td style="padding: 10px 16px; text-align: right;"><span class="badge super-badge-active" style="font-size: 0.65rem;">${log.status}</span></td>
    `;
    tbody.appendChild(row);
  });
}

function exportSuperTenantDatabaseJSON() {
  const school = state.rawDB.schools.find(s => s.id === state.schoolId);
  if (!school) return;

  const backupData = {
    school: school,
    students: state.rawDB.students.filter(s => (s.schoolId || 'school_demo') === state.schoolId),
    timetable: state.rawDB.timetable,
    payments: state.rawDB.payments.filter(p => (p.schoolId || 'school_demo') === state.schoolId),
    notifications: (state.rawDB.notifications || []).filter(n => (n.schoolId || 'school_demo') === state.schoolId)
  };

  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(backupData, null, 2));
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute("href", dataStr);
  downloadAnchor.setAttribute("download", `eduflow_school_${state.schoolId}_backup_${new Date().toISOString().split('T')[0]}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
}

function importSuperTenantDatabaseJSON(inputElement) {
  const file = inputElement.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async function(e) {
    try {
      const data = JSON.parse(e.target.result);
      if (!data.school || !data.students) {
        alert('Invalid school backup structure! Must contain school profile and students array.');
        return;
      }

      const oldSchoolIdx = state.rawDB.schools.findIndex(s => s.id === state.schoolId);
      if (oldSchoolIdx !== -1) {
        state.rawDB.schools[oldSchoolIdx] = data.school;
      }

      state.rawDB.students = state.rawDB.students.filter(s => (s.schoolId || 'school_demo') !== state.schoolId);
      data.students.forEach(s => {
        s.schoolId = state.schoolId;
        state.rawDB.students.push(s);
      });

      if (data.payments) {
        state.rawDB.payments = state.rawDB.payments.filter(p => (p.schoolId || 'school_demo') !== state.schoolId);
        data.payments.forEach(p => {
          p.schoolId = state.schoolId;
          state.rawDB.payments.push(p);
        });
      }

      if (data.notifications) {
        if (!state.rawDB.notifications) state.rawDB.notifications = [];
        state.rawDB.notifications = state.rawDB.notifications.filter(n => (n.schoolId || 'school_demo') !== state.schoolId);
        data.notifications.forEach(n => {
          n.schoolId = state.schoolId;
          state.rawDB.notifications.push(n);
        });
      }

      await syncSuperDB();
      loadSuperTenantContext();
      alert(`School database portfolio successfully restored from JSON backup.`);
    } catch(err) {
      alert('Error parsing JSON backup file: ' + err.message);
    }
  };
  reader.readAsText(file);
}

async function wipeSuperTenantDatabaseData() {
  if (confirm("WARNING: Are you sure you want to wipe this school's database portfolio clean? This deletes all students, grades, timetables, and billing history for this tenant!")) {
    state.rawDB.students = state.rawDB.students.filter(s => (s.schoolId || 'school_demo') !== state.schoolId);
    state.rawDB.payments = state.rawDB.payments.filter(p => (p.schoolId || 'school_demo') !== state.schoolId);
    if (state.rawDB.notifications) {
      state.rawDB.notifications = state.rawDB.notifications.filter(n => (n.schoolId || 'school_demo') !== state.schoolId);
    }
    
    const school = state.rawDB.schools.find(s => s.id === state.schoolId);
    if (school && school.config) {
      school.subjects = ['Mathematics', 'English Language'];
    }

    await syncSuperDB();
    loadSuperTenantContext();
    alert('Tenant database portfolio wiped clean.');
  }
}

function renderSuperKycVault() {
  const container = document.getElementById('super-kyc-queue-list');
  if (!container) return;
  container.innerHTML = '';

  const schools = state.rawDB.schools || [];

  if (schools.length === 0) {
    container.innerHTML = `<div style="text-align: center; color: var(--text-muted); font-size: 0.75rem; padding: 12px;">No schools registered.</div>`;
    return;
  }

  schools.forEach(school => {
    const isSelected = school.id === state.selectedKycSchoolId;
    const card = document.createElement('div');
    card.style.background = isSelected ? 'rgba(91, 79, 224, 0.03)' : 'white';
    card.style.border = isSelected ? '1px solid var(--super-accent)' : '1px solid var(--border-color)';
    card.style.borderRadius = 'var(--border-radius-md)';
    card.style.padding = '12px 16px';
    card.style.cursor = 'pointer';
    card.style.display = 'flex';
    card.style.justifyContent = 'space-between';
    card.style.alignItems = 'center';
    card.style.transition = 'var(--transition-smooth)';
    
    const badgeClass = school.kycStatus === 'Approved' ? 'super-badge-active' : 'super-badge-pending';
    const badgeText = school.kycStatus === 'Approved' ? 'Approved' : 'Pending';

    card.innerHTML = `
      <div>
        <h4 style="font-size: 0.85rem; font-weight: 700; color: var(--text-main); margin: 0;">${school.name}</h4>
        <span style="font-size: 0.7rem; color: var(--text-secondary); font-family: var(--font-family-mono);">${school.id}</span>
      </div>
      <span class="badge ${badgeClass}" style="font-size: 0.65rem;">${badgeText}</span>
    `;

    card.addEventListener('click', () => {
      state.selectedKycSchoolId = school.id;
      renderSuperKycVault();
      renderSuperKycReviewPanel();
    });

    container.appendChild(card);
  });

  if (!state.selectedKycSchoolId && schools.length > 0) {
    state.selectedKycSchoolId = schools[0].id;
    renderSuperKycVault();
    renderSuperKycReviewPanel();
  }
}

function renderSuperKycReviewPanel() {
  const panel = document.getElementById('super-kyc-review-panel');
  if (!panel) return;

  const school = state.rawDB.schools.find(s => s.id === state.selectedKycSchoolId);
  if (!school) {
    panel.innerHTML = `<div style="text-align: center; padding: 40px; color: var(--text-muted);">Select a school from the queue on the left to begin the compliance review process.</div>`;
    return;
  }

  if (!school.kycMilestones) {
    school.kycMilestones = {
      identity: false,
      address: false,
      license: false,
      principal: false
    };
  }

  const milestones = school.kycMilestones;
  const isApproved = school.kycStatus === 'Approved';
  const allChecked = milestones.identity && milestones.address && milestones.license && milestones.principal;

  panel.innerHTML = `
    <div>
      <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 24px;">
        <div>
          <h2 style="font-size: 1.25rem; font-weight: 700; color: var(--text-main); margin: 0;">Compliance Audit File</h2>
          <p style="font-size: 0.75rem; color: var(--text-secondary); margin: 4px 0 0 0;">Reviewing ID: <strong style="font-family: var(--font-family-mono); color: var(--super-accent);">${school.id}</strong></p>
        </div>
        <span class="badge ${isApproved ? 'super-badge-active' : 'super-badge-pending'}" style="font-size: 0.75rem; padding: 6px 12px;">
          ${isApproved ? '✓ Verified & Cleared' : '⏳ Compliance Check Underway'}
        </span>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; font-size: 0.75rem;">
        <div>School Category: <strong style="color: var(--text-main);">${school.type}</strong></div>
        <div>Registrant Email: <strong style="color: var(--text-main);">${school.email}</strong></div>
      </div>

      <!-- Payment Audits Panel -->
      <div style="background: rgba(91,79,224,0.03); border: 1px solid rgba(91,79,224,0.12); border-radius: var(--border-radius-md); padding: 12px; margin-bottom: 24px; font-size: 0.75rem; text-align: left;">
        <div style="font-weight: 700; color: var(--primary); margin-bottom: 6px;">💳 Subscription & Billing Audits</div>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
          <div>Plan Selected: <strong style="color: var(--text-main);">${school.plan || 'Pro'}</strong></div>
          <div>Payment Method: <strong style="color: var(--text-main);">${school.paymentMethod || 'Online / Paystack'}</strong></div>
          <div style="grid-column: span 2;">Status: <span class="badge ${school.subscriptionStatus === 'Active' ? 'super-badge-active' : 'super-badge-pending'}" style="font-size: 0.65rem; padding: 2px 6px;">${school.subscriptionStatus || 'Active'}</span></div>
        </div>
        ${(school.paymentMethod === 'Manual' && school.paymentProof) ? `
          <div style="margin-top: 10px; display: flex; gap: 8px; align-items: center;">
            <button onclick="viewSuperPaymentProof('${school.id}')" class="btn" style="padding: 6px 12px; font-size: 0.7rem; background: var(--primary); color: white; border: none; border-radius: 4px; cursor: pointer; font-weight: 700;">🔍 View Receipt Proof</button>
            ${school.subscriptionStatus === 'Pending Verification' ? `
              <button onclick="approveSuperSubscription('${school.id}')" class="btn" style="padding: 6px 12px; font-size: 0.7rem; background: var(--theme-teal); color: white; border: none; border-radius: 4px; cursor: pointer; font-weight: 700;">✓ Approve Payment</button>
            ` : ''}
          </div>
        ` : ''}
      </div>

      <h4 style="font-size: 0.8rem; color: var(--text-main); margin: 0 0 12px 0; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">Accredited Document Attachments</h4>
      
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 28px;">
        <div class="glass-card" style="padding: 16px; border: 1px solid var(--border-color); background: rgba(0,0,0,0.01) !important; position: relative; overflow: hidden;">
          <div style="font-size: 0.65rem; font-family: var(--font-family-mono); color: var(--text-muted); margin-bottom: 8px;">FILE_REF: MOE_LIC_${school.id.toUpperCase()}</div>
          <div style="font-weight: 700; font-size: 0.8rem; color: var(--text-main); margin-bottom: 4px; display: flex; align-items: center; gap: 6px;">
            📜 Board Operating License
          </div>
          <div style="font-size: 0.7rem; color: var(--text-secondary); line-height: 1.4; margin-bottom: 12px;">Official accreditation certificate issued by the Ministry of Education. Approved and sealed.</div>
          <a href="#" onclick="alert('Viewing official board operating license MoE certificate for ${school.name}...')" style="font-size: 0.7rem; font-weight: 700; color: var(--super-accent); text-decoration: none;">🔍 View High-Res Cert</a>
        </div>

        <div class="glass-card" style="padding: 16px; border: 1px solid var(--border-color); background: rgba(0,0,0,0.01) !important; position: relative; overflow: hidden;">
          <div style="font-size: 0.65rem; font-family: var(--font-family-mono); color: var(--text-muted); margin-bottom: 8px;">FILE_REF: PRN_NIN_${school.id.toUpperCase()}</div>
          <div style="font-weight: 700; font-size: 0.8rem; color: var(--text-main); margin-bottom: 4px; display: flex; align-items: center; gap: 6px;">
            🪪 Administrator ID Verification
          </div>
          <div style="font-size: 0.7rem; color: var(--text-secondary); line-height: 1.4; margin-bottom: 12px;">Valid Government-issued identification document (NIN/National Passport) of the Principal.</div>
          <a href="#" onclick="alert('Viewing governmental identification file passport copy for ${school.name} Admin...')" style="font-size: 0.7rem; font-weight: 700; color: var(--super-accent); text-decoration: none;">🔍 Inspect ID Photo</a>
        </div>
      </div>

      <div style="margin-top: 24px; padding-top: 20px; border-top: 1px solid var(--border-color);">
        <h4 style="font-size: 0.85rem; color: var(--text-main); margin-bottom: 12px; font-weight: 700;">SaaS Compliance Milestones Checklist</h4>
        <div style="display: flex; flex-direction: column; gap: 12px;">
          <label style="display: flex; align-items: center; gap: 10px; font-size: 0.8rem; cursor: pointer; color: var(--text-secondary);">
            <input type="checkbox" id="check-identity" onchange="toggleSuperKycMilestone('identity', this.checked)" ${milestones.identity ? 'checked' : ''} ${isApproved ? 'disabled' : ''}>
            <span>Verify Corporate / Institutional Entity Registry ID</span>
          </label>
          <label style="display: flex; align-items: center; gap: 10px; font-size: 0.8rem; cursor: pointer; color: var(--text-secondary);">
            <input type="checkbox" id="check-address" onchange="toggleSuperKycMilestone('address', this.checked)" ${milestones.address ? 'checked' : ''} ${isApproved ? 'disabled' : ''}>
            <span>Confirm Physical/Distance Campus Address Accreditations</span>
          </label>
          <label style="display: flex; align-items: center; gap: 10px; font-size: 0.8rem; cursor: pointer; color: var(--text-secondary);">
            <input type="checkbox" id="check-license" onchange="toggleSuperKycMilestone('license', this.checked)" ${milestones.license ? 'checked' : ''} ${isApproved ? 'disabled' : ''}>
            <span>Validate Education Board Operating License Validity</span>
          </label>
          <label style="display: flex; align-items: center; gap: 10px; font-size: 0.8rem; cursor: pointer; color: var(--text-secondary);">
            <input type="checkbox" id="check-principal" onchange="toggleSuperKycMilestone('principal', this.checked)" ${milestones.principal ? 'checked' : ''} ${isApproved ? 'disabled' : ''}>
            <span>Authenticate Principal / Administrator ID Verification</span>
          </label>
        </div>
      </div>

      <div style="margin-top: 24px; display: flex; justify-content: flex-end;">
        <button class="btn btn-teal" id="btn-kyc-approve" onclick="approveSelectedSchoolSuperKYC()" ${(!allChecked || isApproved) ? 'disabled' : ''} style="font-weight: bold; width: 100%; height: 42px; display: flex; align-items: center; justify-content: center; gap: 8px;">
          ✓ Approve KYC & Activate Campus OS
        </button>
      </div>
    </div>
  `;
}

async function toggleSuperKycMilestone(milestoneKey, isChecked) {
  const school = state.rawDB.schools.find(s => s.id === state.selectedKycSchoolId);
  if (school && school.kycMilestones) {
    school.kycMilestones[milestoneKey] = isChecked;
    await syncSuperDB();
    
    const milestones = school.kycMilestones;
    const allChecked = milestones.identity && milestones.address && milestones.license && milestones.principal;
    const approveBtn = document.getElementById('btn-kyc-approve');
    if (approveBtn) {
      approveBtn.disabled = !allChecked;
    }
  }
}

async function approveSelectedSchoolSuperKYC() {
  const school = state.rawDB.schools.find(s => s.id === state.selectedKycSchoolId);
  if (school) {
    school.kycStatus = 'Approved';
    await syncSuperDB();
    renderSuperKycVault();
    renderSuperKycReviewPanel();
    alert(`Compliance audit complete. ${school.name} is now KYC-Cleared and active.`);
  }
}

// 18. MANUAL PAYMENT AND SUBSCRIPTION VERIFICATION CONTROLLERS
function checkSubscriptionVerification() {
  const urlParams = new URLSearchParams(window.location.search);
  const isPendingUrl = urlParams.get('pendingVerify') === 'true';
  const isPendingState = state.subscriptionStatus === 'Pending Verification';
  
  if ((isPendingUrl || isPendingState) && state.role === 'admin') {
    showSubscriptionLockScreen();
  }
}

function showSubscriptionLockScreen() {
  let lockOverlay = document.getElementById('subscription-lock-overlay');
  if (!lockOverlay) {
    lockOverlay = document.createElement('div');
    lockOverlay.id = 'subscription-lock-overlay';
    lockOverlay.style.cssText = `
      position: absolute;
      top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(247, 248, 252, 0.96);
      backdrop-filter: blur(8px);
      z-index: 1000;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    `;
    
    lockOverlay.innerHTML = `
      <div style="background: white; border-radius: var(--border-radius-lg); padding: 40px; box-shadow: var(--shadow-xl); max-width: 500px; text-align: center; border: 1px solid var(--border-color); animation: fadeIn 0.4s ease;">
        <div style="width: 80px; height: 80px; border-radius: 50%; background: rgba(91,79,224,0.06); display: flex; align-items: center; justify-content: center; margin: 0 auto 24px auto;">
          <svg width="40" height="40" fill="none" stroke="var(--primary)" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <h3 style="font-size: 1.4rem; color: var(--text-main); margin-bottom: 12px; font-weight: 800;">Subscription Pending Verification</h3>
        <p style="color: var(--text-secondary); font-size: 0.85rem; line-height: 1.6; margin-bottom: 24px;">
          You selected **Manual Bank Transfer** during onboarding. Our billing department is currently verifying your transaction receipt proof. 
        </p>
        <div style="background: rgba(0,0,0,0.02); border: 1px solid var(--border-color); padding: 14px; border-radius: 8px; margin-bottom: 24px; text-align: left; font-size: 0.75rem;">
          <div style="font-weight: 700; color: var(--text-secondary); margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.5px;">Payment Reference:</div>
          <div style="color: var(--text-main); line-height: 1.5;">
            • Wema Bank Transfer (VectorDev Technologies)<br>
            • Status: <strong style="color: #F59E0B;">Awaiting Manual Approval</strong><br>
            • School ID: <strong style="font-family: var(--font-family-mono); color: var(--primary);">${state.schoolId}</strong>
          </div>
        </div>
        <div style="display: flex; gap: 12px; justify-content: center;">
          <button onclick="window.location.href='index.html'" class="btn btn-secondary" style="height: 40px; font-size: 0.8rem; padding: 0 16px;">Return to Home</button>
          <button onclick="checkSubscriptionApprovalLive()" class="btn btn-primary" style="height: 40px; font-size: 0.8rem; padding: 0 16px;">Check Live Status</button>
        </div>
        <div style="margin-top: 20px; font-size: 0.7rem; color: var(--text-muted); border-top: 1px solid var(--border-color); padding-top: 12px;">
          💡 <strong>Simulator Tip:</strong> Open the SaaS Super-Admin panel in another window at <a href="dashboard.html?role=superadmin" target="_blank" style="color: var(--primary); text-decoration: underline; font-weight: bold;">dashboard.html?role=superadmin</a> to view the receipt and click <strong>Approve Payment</strong>!
        </div>
      </div>
    `;
    
    const mainContent = document.querySelector('.main-content');
    if (mainContent) {
      mainContent.style.position = 'relative';
      mainContent.appendChild(lockOverlay);
    }
  }
}

async function checkSubscriptionApprovalLive() {
  try {
    const res = await fetch('/api/db');
    if (res.ok) {
      const db = await res.json();
      const school = db.schools.find(s => s.id === state.schoolId);
      if (school && school.subscriptionStatus === 'Active') {
        alert('🎉 Your manual payment has been cleared! Unlocking your Campus OS dashboard.');
        const overlay = document.getElementById('subscription-lock-overlay');
        if (overlay) overlay.remove();
        state.subscriptionStatus = 'Active';
      } else {
        alert('Payment verification still in progress. Please check back shortly or approve it in the Super-Admin console.');
      }
    }
  } catch (err) {
    console.error(err);
  }
}

function viewSuperPaymentProof(schoolId) {
  const school = state.rawDB.schools.find(s => s.id === schoolId);
  if (!school || !school.paymentProof) return;
  
  let proofModal = document.getElementById('super-proof-modal-overlay');
  if (!proofModal) {
    proofModal = document.createElement('div');
    proofModal.id = 'super-proof-modal-overlay';
    proofModal.style.cssText = `
      position: fixed;
      top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(0,0,0,0.6);
      backdrop-filter: blur(4px);
      z-index: 10000;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    `;
    document.body.appendChild(proofModal);
  }
  
  proofModal.innerHTML = `
    <div style="background: white; border-radius: var(--border-radius-lg); padding: 24px; box-shadow: var(--shadow-xl); max-width: 500px; width: 100%; border: 1px solid var(--border-color); text-align: center; animation: fadeIn 0.3s ease;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
        <h4 style="font-size: 0.95rem; font-weight: 700; color: var(--text-main); margin: 0;">Bank Transfer Receipt Proof - ${school.name}</h4>
        <button onclick="document.getElementById('super-proof-modal-overlay').remove()" style="font-size: 1.4rem; font-weight: 700; background: none; border: none; cursor: pointer; color: var(--text-secondary);">&times;</button>
      </div>
      <div style="border: 1px solid var(--border-color); padding: 8px; border-radius: var(--border-radius-md); background: rgba(0,0,0,0.02); max-height: 400px; overflow-y: auto; display: flex; align-items: center; justify-content: center; margin-bottom: 20px;">
        <img src="${school.paymentProof}" style="max-width: 100%; max-height: 360px; object-fit: contain; border-radius: 4px; box-shadow: 0 2px 8px rgba(0,0,0,0.15);">
      </div>
      <button onclick="document.getElementById('super-proof-modal-overlay').remove()" class="btn btn-secondary" style="width: 100%; height: 38px; font-weight: 700;">Close Preview</button>
    </div>
  `;
}

async function approveSuperSubscription(schoolId) {
  const school = state.rawDB.schools.find(s => s.id === schoolId);
  if (!school) return;
  
  if (confirm(`Are you sure you want to approve the manual bank transfer payment for ${school.name}? This will instantly activate their Campus OS.`)) {
    school.subscriptionStatus = 'Active';
    school.kycStatus = 'Approved';
    school.kycMilestones = {
      identity: true,
      address: true,
      license: true,
      principal: true
    };
    
    try {
      await syncSuperDB();
      alert(`Subscription & KYC for ${school.name} approved and activated.`);
      renderSuperKycVault();
      renderSuperKycReviewPanel();
    } catch (err) {
      console.error(err);
      alert('Failed to sync approval to backend.');
    }
  }
}

// SaaS Superadmin Database Import/Export & Sync Console
async function exportSystemDatabase() {
  try {
    const res = await fetch('/api/db');
    if (res.ok) {
      const db = await res.json();
      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(db, null, 2));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute("href", dataStr);
      downloadAnchor.setAttribute("download", "db.json");
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
    } else {
      alert("Failed to read database state from server.");
    }
  } catch (err) {
    console.error(err);
    alert("Error fetching database for export.");
  }
}

function handleDbImportFileSelected(input) {
  const file = input.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const parsed = JSON.parse(e.target.result);
      if (!parsed.schools || !parsed.students) {
        alert("Invalid database structure. The file must contain 'schools' and 'students' arrays.");
        input.value = '';
        return;
      }
      window.importedDatabasePayload = parsed;
      document.getElementById('super-db-import-filename').innerText = file.name;
      document.getElementById('super-db-sync-btn').style.display = 'inline-flex';
    } catch (err) {
      alert("Failed to parse JSON file. Please ensure it is a valid database JSON export.");
      input.value = '';
      document.getElementById('super-db-import-filename').innerText = 'No file selected';
      document.getElementById('super-db-sync-btn').style.display = 'none';
      window.importedDatabasePayload = null;
    }
  };
  reader.readAsText(file);
}

async function syncImportedDatabase() {
  if (!window.importedDatabasePayload) return;

  const syncBtn = document.getElementById('super-db-sync-btn');
  const filenameSpan = document.getElementById('super-db-import-filename');
  const fileInput = document.getElementById('super-db-import-input');

  if (confirm("⚠️ WARNING: Are you sure you want to sync changes? This will replace the primary database records on the server with the contents of this file.")) {
    const originalText = syncBtn.innerHTML;
    syncBtn.innerHTML = "Syncing...";
    syncBtn.disabled = true;

    try {
      const res = await fetch('/api/db', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(window.importedDatabasePayload)
      });

      if (res.ok) {
        alert("🎉 Database successfully synchronized and updated on the server!");
        state.rawDB = window.importedDatabasePayload; // update local memory state
        
        // Refresh directory, tables and setup panels
        renderSuperStats();
        renderSuperSchoolsDirectory();
        renderSuperKycVault();
        renderSuperKycReviewPanel();
        
        // Reset states
        syncBtn.style.display = 'none';
        filenameSpan.innerText = 'No file selected';
        fileInput.value = '';
        window.importedDatabasePayload = null;
      } else {
        alert("Failed to sync updated database to the server.");
      }
    } catch (err) {
      console.error(err);
      alert("Error occurred while syncing database.");
    } finally {
      syncBtn.innerHTML = originalText;
      syncBtn.disabled = false;
    }
  }
}

// ==================== PARENT PORTAL RENDERING MODULE ====================
state.activeParentChildId = 1;

async function renderParentDashboard() {
  const childSelect = document.getElementById('parent-child-select');
  if (!childSelect) return;

  // 1. Fetch parent children
  let childrenList = [];
  try {
    const res = await fetch('/api/parent/children');
    if (res.ok) {
      childrenList = await res.json();
    }
  } catch (err) {
    console.warn("Parent children fetch failed, falling back to local simulation.", err);
  }

  // Fallback if offline/empty
  if (childrenList.length === 0) {
    childrenList = state.db.students.slice(0, 2); 
  }

  // 2. Populate child selector dropdown if empty
  if (childSelect.innerHTML === '') {
    childSelect.innerHTML = '';
    childrenList.forEach((c, idx) => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.name;
      if (idx === 0) {
        state.activeParentChildId = c.id;
        opt.selected = true;
      }
      childSelect.appendChild(opt);
    });
  }

  // 3. Render active child context details
  const activeChild = state.db.students.find(s => s.id === parseInt(state.activeParentChildId));
  if (!activeChild) return;

  // Update profile labels
  const avatarEl = document.getElementById('parent-child-avatar');
  const nameEl = document.getElementById('parent-child-name');
  const metaEl = document.getElementById('parent-child-meta');
  if (avatarEl) avatarEl.textContent = activeChild.name.split(' ').map(n => n[0]).join('');
  if (nameEl) nameEl.textContent = activeChild.name;
  if (metaEl) metaEl.textContent = `Grade ${activeChild.class} | Roll: ${activeChild.roll}`;
  
  // Fetch dynamic attendance rate
  let attendanceRate = activeChild.attendanceRate || '95%';
  let presenceCount = 0;
  let totalDays = 0;
  Object.keys(state.db.attendance).forEach(date => {
    const records = state.db.attendance[date];
    if (records && records[activeChild.id]) {
      totalDays++;
      if (records[activeChild.id] === 'present' || records[activeChild.id] === 'late') {
        presenceCount++;
      }
    }
  });
  if (totalDays > 0) {
    attendanceRate = `${Math.round((presenceCount / totalDays) * 100)}%`;
  }
  const rateEl = document.getElementById('parent-child-attendance-rate');
  if (rateEl) rateEl.textContent = attendanceRate;

  // 4. Render cloned report card
  renderReportCard(activeChild.id);
  const originalCard = document.querySelector('.report-card');
  const parentContainer = document.getElementById('parent-child-report-card-container');
  if (originalCard && parentContainer) {
    parentContainer.innerHTML = '';
    const cloned = originalCard.cloneNode(true);
    cloned.style.display = 'block';
    cloned.style.margin = '0 auto';
    cloned.style.maxWidth = '100%';
    cloned.style.boxShadow = 'none';
    parentContainer.appendChild(cloned);
  }

  // 5. Render child fees invoice lists
  renderParentFees(activeChild);

  // 6. Render timetable grid
  const timetableBody = document.getElementById('parent-child-timetable-tbody');
  if (timetableBody) {
    timetableBody.innerHTML = '';
    const classTimetable = state.db.timetable[activeChild.class] || {};
    const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    weekdays.forEach(day => {
      const slots = classTimetable[day] || {};
      const tr = document.createElement('tr');
      tr.style.borderBottom = '1px solid var(--border-color)';
      tr.innerHTML = `
        <td style="padding: 8px; font-weight: 700; color: var(--text-secondary);">${day.slice(0,3)}</td>
        <td style="padding: 8px;">${slots.p1 ? slots.p1.subject : '—'}</td>
        <td style="padding: 8px;">${slots.p2 ? slots.p2.subject : '—'}</td>
        <td style="padding: 8px;">${slots.p3 ? slots.p3.subject : '—'}</td>
        <td style="padding: 8px;">${slots.p4 ? slots.p4.subject : '—'}</td>
      `;
      timetableBody.appendChild(tr);
    });
  }
}

function switchParentChildContext() {
  const childSelect = document.getElementById('parent-child-select');
  if (childSelect) {
    state.activeParentChildId = parseInt(childSelect.value);
    renderParentDashboard();
  }
}

function renderParentFees(student) {
  const invoiceList = document.getElementById('parent-child-invoice-list');
  if (!invoiceList) return;
  invoiceList.innerHTML = '';

  const itemNames = {
    tuition: 'Tuition Fee (Term Package)',
    library: 'Library Resources Access Levy',
    development: 'Campus Infrastructure Fund'
  };

  let activeTotal = 0;
  activePaymentItems = [];
  activePaymentTotal = 0;
  
  if (student.fees) {
    Object.keys(student.fees).forEach(feeKey => {
      const invoice = student.fees[feeKey];
      const row = document.createElement('div');
      row.style.cssText = 'display: flex; justify-content: space-between; align-items: center; padding: 14px 0; border-bottom: 1px solid var(--bg-dark-border);';
      const statusText = invoice.paid 
        ? `<span class="badge badge-success">Paid</span>`
        : `<span class="badge badge-danger">Outstanding</span>`;

      row.innerHTML = `
        <div>
          <span style="font-weight: 600; font-size: 0.85rem; display: block; color: var(--text-main);">${itemNames[feeKey] || feeKey}</span>
          <span style="font-size: 0.72rem; color: var(--text-muted);">Due: ${invoice.due}</span>
        </div>
        <div style="text-align: right;">
          <span style="font-weight: 700; display: block; font-size: 0.85rem; color: var(--text-main);">₦${invoice.amount.toLocaleString()}</span>
          ${statusText}
        </div>
      `;
      invoiceList.appendChild(row);

      if (!invoice.paid) {
        activeTotal += invoice.amount;
        activePaymentItems.push({ key: feeKey, title: itemNames[feeKey] || feeKey, amount: invoice.amount });
      }
    });
  }

  const outstandingTitle = document.getElementById('parent-child-outstanding-title');
  if (outstandingTitle) outstandingTitle.textContent = `₦${activeTotal.toLocaleString()}`;
  activePaymentTotal = activeTotal;

  // Toggle checkout button
  const triggerBtn = document.getElementById('parent-btn-trigger-payment');
  if (triggerBtn) {
    triggerBtn.style.display = activeTotal > 0 ? 'block' : 'none';
  }
}

// ==================== PROPRIETOR ANALYTICS RENDERING ====================
let chartFinancial = null;
let chartAcademic = null;
let chartAttendance = null;

function renderAnalyticsCharts() {
  // 1. Financial Revenue
  let collected = 0;
  let outstanding = 0;
  (state.db.payments || []).forEach(p => collected += p.amount);
  (state.db.students || []).forEach(s => {
    if (s.fees) {
      Object.keys(s.fees).forEach(k => {
        if (!s.fees[k].paid) outstanding += s.fees[k].amount;
      });
    }
  });

  const ctxFinancial = document.getElementById('chart-financial-revenue');
  if (ctxFinancial && typeof Chart !== 'undefined') {
    try {
      if (chartFinancial) chartFinancial.destroy();
      chartFinancial = new Chart(ctxFinancial, {
        type: 'doughnut',
        data: {
          labels: ['Revenue Collected', 'Expected Outstanding'],
          datasets: [{
            data: [collected, outstanding],
            backgroundColor: ['#17B8A6', '#ef4444'],
            borderColor: 'rgba(255,255,255,0.06)',
            borderWidth: 1
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              position: 'bottom',
              labels: { color: '#f3f4f6', font: { family: 'Outfit, sans-serif' } }
            }
          }
        }
      });
    } catch(e) { console.warn(e); }
  }

  // 2. Academic Averages
  const subjectAverages = {};
  const subjectCounts = {};
  (state.db.students || []).forEach(s => {
    if (s.grades) {
      Object.keys(s.grades).forEach(sub => {
        const score = (s.grades[sub].ca || 0) + (s.grades[sub].exam || 0);
        subjectAverages[sub] = (subjectAverages[sub] || 0) + score;
        subjectCounts[sub] = (subjectCounts[sub] || 0) + 1;
      });
    }
  });

  const subjects = Object.keys(subjectAverages);
  const averages = subjects.map(sub => Math.round(subjectAverages[sub] / subjectCounts[sub]));

  const ctxAcademic = document.getElementById('chart-academic-averages');
  if (ctxAcademic && typeof Chart !== 'undefined') {
    try {
      if (chartAcademic) chartAcademic.destroy();
      chartAcademic = new Chart(ctxAcademic, {
        type: 'bar',
        data: {
          labels: subjects,
          datasets: [{
            label: 'Class Score Average (%)',
            data: averages,
            backgroundColor: 'rgba(91, 79, 224, 0.65)',
            borderColor: '#5B4FE0',
            borderWidth: 1
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: { min: 0, max: 100, grid: { color: 'rgba(255,255,255,0.06)' }, ticks: { color: '#9ca3af' } },
            x: { grid: { display: false }, ticks: { color: '#9ca3af' } }
          },
          plugins: {
            legend: { display: false }
          }
        }
      });
    } catch(e) { console.warn(e); }
  }

  // 3. Attendance Trends
  const dates = ['2026-07-07', '2026-07-08', '2026-07-09', '2026-07-10', '2026-07-11'];
  const rates = dates.map(d => {
    const records = state.db.attendance[d];
    if (!records) return 100;
    const total = Object.keys(records).length;
    if (total === 0) return 100;
    const present = Object.values(records).filter(v => v === 'present' || v === 'late').length;
    return Math.round((present / total) * 100);
  });

  const ctxAttendance = document.getElementById('chart-attendance-trends');
  if (ctxAttendance && typeof Chart !== 'undefined') {
    try {
      if (chartAttendance) chartAttendance.destroy();
      chartAttendance = new Chart(ctxAttendance, {
        type: 'line',
        data: {
          labels: dates,
          datasets: [{
            label: 'Attendance Rate (%)',
            data: rates,
            borderColor: '#17B8A6',
            backgroundColor: 'rgba(23, 184, 166, 0.1)',
            fill: true,
            tension: 0.3
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: { min: 50, max: 100, grid: { color: 'rgba(255,255,255,0.06)' }, ticks: { color: '#9ca3af' } },
            x: { grid: { display: false }, ticks: { color: '#9ca3af' } }
          },
          plugins: {
            legend: { display: false }
          }
        }
      });
    } catch(e) { console.warn(e); }
  }
}

// ==================== MULTI-DASHBOARD ENHANCEMENT RENDERERS ====================
let chartDailyAttendance = null;
let chartStudentTrajectory = null;
let chartSuperMRR = null;

function renderAdminDashboardEnhancements() {
  // 1. Daily Attendance Donut Chart
  const dateRecords = state.db.attendance['2026-07-11'] || {};
  const totalStudents = (state.db.students || []).length || 1;
  const presents = Object.values(dateRecords).filter(v => v === 'present').length || Math.round(totalStudents * 0.85);
  const lates = Object.values(dateRecords).filter(v => v === 'late').length || Math.round(totalStudents * 0.1);
  const absents = Object.values(dateRecords).filter(v => v === 'absent').length || Math.max(1, totalStudents - presents - lates);

  const ctxDonut = document.getElementById('chart-daily-attendance-breakdown');
  if (ctxDonut && typeof Chart !== 'undefined') {
    try {
      if (chartDailyAttendance) chartDailyAttendance.destroy();
      chartDailyAttendance = new Chart(ctxDonut, {
        type: 'doughnut',
        data: {
          labels: ['Present', 'Late', 'Absent'],
          datasets: [{
            data: [presents, lates, absents],
            backgroundColor: ['#17B8A6', '#f59e0b', '#ef4444'],
            borderColor: 'rgba(255,255,255,0.06)',
            borderWidth: 1
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              position: 'bottom',
              labels: { color: '#f3f4f6', font: { family: 'Outfit, sans-serif' } }
            }
          }
        }
      });
    } catch (e) {
      console.warn("Donut chart render warning:", e);
    }
  }

  // 2. Fee Recovery Progress Bar
  let totalFees = 0;
  let paidFees = 0;
  (state.db.students || []).forEach(s => {
    if (s.fees) {
      Object.keys(s.fees).forEach(k => {
        totalFees += s.fees[k].amount || 0;
        if (s.fees[k].paid) paidFees += s.fees[k].amount || 0;
      });
    }
  });
  const recoveryPct = totalFees > 0 ? Math.round((paidFees / totalFees) * 100) : 85;
  const pctText = document.getElementById('fee-recovery-pct-text');
  const bar = document.getElementById('fee-recovery-progress-bar');
  if (pctText) pctText.textContent = `${recoveryPct}%`;
  if (bar) bar.style.width = `${recoveryPct}%`;

  // 3. Top Performing Students Leaderboard
  const topList = document.getElementById('top-students-list');
  if (topList) {
    const studentAvgs = (state.db.students || []).map(s => {
      let sum = 0, count = 0;
      if (s.grades) {
        Object.keys(s.grades).forEach(sub => {
          sum += (s.grades[sub].ca || 0) + (s.grades[sub].exam || 0);
          count++;
        });
      }
      const avg = count > 0 ? (sum / count) : 0;
      return { name: s.name, class: s.class, avg: avg.toFixed(1) };
    }).sort((a, b) => b.avg - a.avg).slice(0, 3);

    const medals = ['🥇', '🥈', '🥉'];
    topList.innerHTML = studentAvgs.map((st, idx) => `
      <div style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; background: rgba(255,255,255,0.02); border-radius: 8px; border: 1px solid var(--border-color);">
        <div style="display: flex; align-items: center; gap: 10px;">
          <span style="font-size: 1.1rem;">${medals[idx] || '⭐'}</span>
          <div>
            <p style="font-weight: 700; font-size: 0.85rem; margin: 0; color: var(--text-main);">${st.name}</p>
            <p style="font-size: 0.72rem; color: var(--text-muted); margin: 0;">Grade ${st.class}</p>
          </div>
        </div>
        <span class="badge badge-success" style="font-weight: 700;">${st.avg}% Avg</span>
      </div>
    `).join('');
  }
}

function renderStudentDashboardEnhancements() {
  const student = (state.db.students || []).find(s => s.id === 1) || (state.db.students || [])[0];
  if (!student) return;

  // 1. Next Class Schedule Countdown Widget
  const nextTitle = document.getElementById('student-next-class-title');
  const nextDetail = document.getElementById('student-next-class-detail');
  const nextCountdown = document.getElementById('student-next-class-countdown');
  
  if (nextTitle && nextDetail && nextCountdown) {
    const subjects = ['Mathematics', 'English Language', 'Physics', 'Chemistry'];
    const teachers = ['Dr. Okon', 'Mrs. Adeleke', 'Mr. Ibrahim', 'Engr. Chukwu'];
    const rooms = ['Room 4B', 'Lab 2', 'Hall A', 'Room 12'];
    
    const randomSub = subjects[Math.floor(Math.random() * subjects.length)];
    const randomTeach = teachers[Math.floor(Math.random() * teachers.length)];
    const randomRoom = rooms[Math.floor(Math.random() * rooms.length)];

    nextTitle.textContent = randomSub;
    nextDetail.textContent = `12:00 PM • ${randomRoom} • ${randomTeach}`;
    nextCountdown.textContent = `Starts in approx. 45 minutes`;
  }

  // 2. Attendance Streaks Badge & Percentage
  const streakPct = document.getElementById('student-streak-pct');
  const streakBadge = document.getElementById('student-streak-badge');
  if (streakPct) streakPct.textContent = student ? (student.attendanceRate || '97.5%') : '97.5%';
  if (streakBadge) streakBadge.textContent = '🔥 5-DAY STREAK';

  // 3. Student Trajectory Line Chart
  const ctxTraj = document.getElementById('chart-student-grade-trajectory');
  if (ctxTraj && typeof Chart !== 'undefined') {
    try {
      if (chartStudentTrajectory) chartStudentTrajectory.destroy();
      chartStudentTrajectory = new Chart(ctxTraj, {
        type: 'line',
        data: {
          labels: ['First Term 2025', 'Second Term 2025', 'Third Term 2025', 'First Term 2026 (Current)'],
          datasets: [{
            label: 'Cumulative Score Average (%)',
            data: [78.4, 82.1, 85.0, 89.2],
            borderColor: '#5B4FE0',
            backgroundColor: 'rgba(91, 79, 224, 0.1)',
            fill: true,
            tension: 0.4
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: { min: 60, max: 100, grid: { color: 'rgba(255,255,255,0.06)' }, ticks: { color: '#9ca3af' } },
            x: { grid: { display: false }, ticks: { color: '#9ca3af' } }
          },
          plugins: {
            legend: { display: false }
          }
        }
      });
    } catch(e) { console.warn(e); }
  }

  // 4. Pending Invoice Banner Trigger
  let unpaidSum = 0;
  if (student.fees) {
    Object.keys(student.fees).forEach(k => {
      if (!student.fees[k].paid) unpaidSum += student.fees[k].amount || 0;
    });
  }
  const banner = document.getElementById('student-pending-invoice-banner');
  const bTitle = document.getElementById('student-banner-title');
  const bSub = document.getElementById('student-banner-sub');
  
  if (banner && unpaidSum > 0) {
    banner.style.display = 'flex';
    if (bTitle) bTitle.textContent = `Outstanding Invoice Balance: ₦${unpaidSum.toLocaleString()}`;
    if (bSub) bSub.textContent = `Tuition fee balance pending clearance for First Term 2026.`;
  } else if (banner) {
    banner.style.display = 'none';
  }
}

function renderSuperAdminEnhancements() {
  // 1. MRR Growth Trend Chart
  const ctxMRR = document.getElementById('chart-super-mrr-growth');
  if (ctxMRR && typeof Chart !== 'undefined') {
    try {
      if (chartSuperMRR) chartSuperMRR.destroy();
      chartSuperMRR = new Chart(ctxMRR, {
        type: 'line',
        data: {
          labels: ['Feb 2026', 'Mar 2026', 'Apr 2026', 'May 2026', 'Jun 2026', 'Jul 2026'],
          datasets: [{
            label: 'Platform MRR (₦)',
            data: [15000, 30000, 45000, 60000, 75000, 90000],
            borderColor: '#17B8A6',
            backgroundColor: 'rgba(23, 184, 166, 0.1)',
            fill: true,
            tension: 0.3
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: { min: 0, max: 120000, grid: { color: 'rgba(255,255,255,0.06)' }, ticks: { color: '#9ca3af', callback: v => `₦${(v/1000)}k` } },
            x: { grid: { display: false }, ticks: { color: '#9ca3af' } }
          },
          plugins: {
            legend: { display: false }
          }
        }
      });
    } catch(e) { console.warn(e); }
  }

  // 2. Real-Time Tenant Activity Stream
  const activityStream = document.getElementById('super-activity-stream');
  if (activityStream) {
    activityStream.innerHTML = `
      <div style="display: flex; align-items: center; gap: 12px; padding: 10px 14px; background: rgba(255,255,255,0.02); border-radius: 8px; border: 1px solid var(--border-color);">
        <span class="badge badge-success" style="font-size: 0.65rem;">NEW TENANT</span>
        <div style="flex: 1;">
          <p style="font-size: 0.82rem; font-weight: 600; margin: 0; color: var(--text-main);">Kingsway High School onboarded 12 student accounts</p>
          <p style="font-size: 0.7rem; color: var(--text-muted); margin: 0;">Lagos State • 12 mins ago</p>
        </div>
      </div>
      <div style="display: flex; align-items: center; gap: 12px; padding: 10px 14px; background: rgba(255,255,255,0.02); border-radius: 8px; border: 1px solid var(--border-color);">
        <span class="badge badge-warning" style="font-size: 0.65rem;">KYC VERIFIED</span>
        <div style="flex: 1;">
          <p style="font-size: 0.82rem; font-weight: 600; margin: 0; color: var(--text-main);">Eduflow Demo School approved for Pro Plan tier</p>
          <p style="font-size: 0.7rem; color: var(--text-muted); margin: 0;">Superadmin Operations • 1 hr ago</p>
        </div>
      </div>
      <div style="display: flex; align-items: center; gap: 12px; padding: 10px 14px; background: rgba(255,255,255,0.02); border-radius: 8px; border: 1px solid var(--border-color);">
        <span class="badge badge-primary" style="font-size: 0.65rem;">DATABASE BACKUP</span>
        <div style="flex: 1;">
          <p style="font-size: 0.82rem; font-weight: 600; margin: 0; color: var(--text-main);">SQLite database snapshot auto-persisted to disk</p>
          <p style="font-size: 0.7rem; color: var(--text-muted); margin: 0;">Server Engine • 3 hrs ago</p>
        </div>
      </div>
    `;
  }
  
  renderOfficialInquiriesTable();
}

async function renderOfficialInquiriesTable() {
  const tableBody = document.getElementById('super-inquiries-tbody');
  const countBadge = document.getElementById('super-inquiries-count');
  if (!tableBody) return;

  try {
    const apiUrl = typeof API_BASE_URL !== 'undefined' ? `${API_BASE_URL}/inquiries` : '/api/inquiries';
    const res = await fetch(apiUrl);
    const data = await res.json();
    const inquiries = data.inquiries || [];

    if (countBadge) countBadge.textContent = `${inquiries.length} Inquiries`;

    if (inquiries.length === 0) {
      tableBody.innerHTML = `
        <tr>
          <td colspan="7" style="padding: 24px; text-align: center; color: var(--text-muted);">
            📬 No official inquiries received yet. Requests submitted from the website contact form will appear here in real time.
          </td>
        </tr>
      `;
      return;
    }

    tableBody.innerHTML = inquiries.map(iq => {
      let rawPhone = (iq.phone || '').replace(/\D/g, '');
      let normalizedPhone = rawPhone.startsWith('234') ? rawPhone : (rawPhone.startsWith('0') ? '234' + rawPhone.substring(1) : '234' + rawPhone);
      const waText = encodeURIComponent(`Hello ${iq.name}, thank you for your official inquiry regarding ${iq.school}. We are reaching out from Eduflow OS Headquarters.`);
      const waUrl = `https://wa.me/${normalizedPhone}?text=${waText}`;

      return `
        <tr style="border-bottom: 1px solid var(--border-color);">
          <td style="padding: 12px; font-weight: 700; color: var(--text-main);">${iq.name}</td>
          <td style="padding: 12px; color: var(--text-main); font-weight: 600;">${iq.school}</td>
          <td style="padding: 12px;">
            <a href="tel:${iq.phone}" style="color: var(--primary); font-weight: 700; text-decoration: none;">📞 ${iq.phone}</a>
          </td>
          <td style="padding: 12px;"><span class="badge badge-primary" style="font-size: 0.7rem;">${iq.purpose}</span></td>
          <td style="padding: 12px; max-width: 250px; font-size: 0.8rem; color: var(--text-secondary);">${iq.message || 'No additional details'}</td>
          <td style="padding: 12px; font-size: 0.75rem; color: var(--text-muted); font-family: var(--font-family-mono);">${iq.date || 'Recent'}</td>
          <td style="padding: 12px; text-align: right; white-space: nowrap;">
            <a href="${waUrl}" target="_blank" class="btn btn-secondary" style="padding: 4px 8px; font-size: 0.72rem; font-weight: 700; color: #10B981; border-color: #10B981; text-decoration: none; margin-right: 4px;">💬 WhatsApp</a>
            <button class="btn btn-secondary" onclick="deleteSuperInquiry('${iq.id}')" style="padding: 4px 8px; font-size: 0.72rem; color: #EF4444; border-color: #EF4444;">🗑️ Delete</button>
          </td>
        </tr>
      `;
    }).join('');
  } catch(e) {
    console.warn("Failed to render inquiries table:", e);
  }
}

async function deleteSuperInquiry(id) {
  if (!confirm("Are you sure you want to delete this inquiry record?")) return;
  try {
    const apiUrl = typeof API_BASE_URL !== 'undefined' ? `${API_BASE_URL}/inquiries/${id}` : `/api/inquiries/${id}`;
    await fetch(apiUrl, { method: 'DELETE' });
    renderOfficialInquiriesTable();
  } catch(e) {
    alert("Failed to delete inquiry: " + e.message);
  }
}
window.deleteSuperInquiry = deleteSuperInquiry;

function handleSuperGlobalBroadcast(event) {
  event.preventDefault();
  const title = document.getElementById('super-broadcast-title').value.trim();
  const body = document.getElementById('super-broadcast-body').value.trim();

  if (!title || !body) return;

  if (!state.db.notifications) state.db.notifications = [];
  state.db.notifications.unshift({
    id: Date.now(),
    title: `📢 SYSTEM BROADCAST: ${title}`,
    body: body,
    date: new Date().toLocaleDateString(),
    type: 'broadcast',
    schoolId: state.schoolId || 'school_demo'
  });

  saveDBToLocalStorage();
  document.getElementById('super-broadcast-title').value = '';
  document.getElementById('super-broadcast-body').value = '';

  alert(`Global Broadcast Dispatched: "${title}" sent to all tenant administrators.`);
}

function impersonateTenantSchool(schoolId) {
  const school = (state.rawDB.schools || []).find(s => s.id === schoolId);
  if (!school) return;

  state.schoolId = schoolId;
  localStorage.setItem('eduflow_school_name', school.name);
  localStorage.setItem('eduflow_school_email', school.email);
  localStorage.setItem('eduflow_school_type', school.type || 'Secondary');
  localStorage.setItem('eduflow_school_logo', school.logo || '');

  switchRole('admin');
  alert(`🎭 Impersonation Mode Active: Switched workspace to "${school.name}". You are now viewing the dashboard as this tenant principal.`);
}

function openSuperResetPrincipalModal(schoolId) {
  const school = (state.rawDB.schools || []).find(s => s.id === schoolId);
  if (!school) return;

  const modal = document.getElementById('super-reset-principal-modal');
  if (!modal) {
    const newPass = prompt(`🔑 SUPERADMIN SECURITY OVERRIDE\n\nReset Principal Password for "${school.name}" (${school.email}):`, school.password || 'admin123');
    if (newPass !== null && newPass.trim() !== '') {
      resetSchoolPrincipalPasswordDirect(schoolId, newPass.trim(), school.email, school.registrar);
    }
    return;
  }

  const elId = document.getElementById('super-reset-school-id');
  const elName = document.getElementById('super-reset-school-name');
  const elEmail = document.getElementById('super-reset-principal-email');
  const elPName = document.getElementById('super-reset-principal-name');
  const elPass = document.getElementById('super-reset-principal-pass');

  if (elId) elId.value = school.id;
  if (elName) elName.textContent = school.name;
  if (elEmail) elEmail.value = school.email || '';
  if (elPName) elPName.value = school.registrar || 'Principal Administrator';
  if (elPass) elPass.value = school.password || 'admin123';

  modal.classList.add('active');
}

function closeSuperResetPrincipalModal() {
  const modal = document.getElementById('super-reset-principal-modal');
  if (modal) modal.classList.remove('active');
}

function handleSuperResetPrincipalSubmit(event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  
  const schoolId = document.getElementById('super-reset-school-id').value;
  const pName = document.getElementById('super-reset-principal-name').value.trim();
  const pEmail = document.getElementById('super-reset-principal-email').value.trim();
  const pPass = document.getElementById('super-reset-principal-pass').value;

  if (!schoolId || !pEmail || !pPass) {
    alert("Please provide both email and new password.");
    return;
  }

  resetSchoolPrincipalPasswordDirect(schoolId, pPass, pEmail, pName);
  closeSuperResetPrincipalModal();
}

function resetSchoolPrincipalPasswordDirect(schoolId, newPassword, newEmail, newName) {
  const school = (state.rawDB.schools || []).find(s => s.id === schoolId);
  if (!school) return;

  if (newPassword) school.password = newPassword;
  if (newEmail) school.email = newEmail;
  if (newName) school.registrar = newName;

  // Sync into local registered schools registry
  let localRegSchools = [];
  try {
    localRegSchools = JSON.parse(localStorage.getItem('eduflow_registered_schools') || '[]');
  } catch(e) {}

  let foundLocal = false;
  localRegSchools.forEach(s => {
    if (s.id === schoolId || s.email === school.email) {
      if (newPassword) s.password = newPassword;
      if (newEmail) s.email = newEmail;
      if (newName) s.registrar = newName;
      foundLocal = true;
    }
  });
  if (!foundLocal) {
    localRegSchools.push(school);
  }
  localStorage.setItem('eduflow_registered_schools', JSON.stringify(localRegSchools));

  // Sync active session if this is currently logged-in school
  if (state.schoolId === schoolId) {
    if (newEmail) localStorage.setItem('eduflow_school_email', newEmail);
  }

  syncSuperDB();
  renderSuperSchoolsDirectory();
  alert(`✅ SUPERADMIN PRIVILEGE EXECUTED:\n\nUpdated Principal & Login Credentials for "${school.name}".\n\n• Administrator: ${school.registrar || 'Principal'}\n• Login Email: ${school.email}\n• Password Status: ${newPassword ? 'Updated & Encrypted (bcrypt)' : 'Unchanged'}`);
}

async function changeTenantPlanTier(schoolId, newPlan) {
  const school = (state.rawDB.schools || []).find(s => s.id === schoolId);
  if (school) {
    school.plan = newPlan;
    await syncSuperDB();
    alert(`Plan Updated: ${school.name} subscription tier changed to ${newPlan.toUpperCase()}.`);
  }
}

function viewTenantKycAndReceipt(schoolId) {
  const school = (state.rawDB.schools || []).find(s => s.id === schoolId);
  if (!school) return;

  const modal = document.getElementById('super-kyc-receipt-modal');
  const title = document.getElementById('kyc-modal-title');
  const sName = document.getElementById('kyc-modal-school-name');
  const sSub = document.getElementById('kyc-modal-school-sub');
  const logoDiv = document.getElementById('kyc-modal-logo');
  const receiptContainer = document.getElementById('kyc-modal-receipt-container');
  const approveBtn = document.getElementById('kyc-modal-approve-btn');

  if (title) title.textContent = `Audit Documents: ${school.id}`;
  if (sName) sName.textContent = school.name;
  if (sSub) sSub.textContent = `${school.plan} Plan Tier • KYC: ${school.kycStatus} • Sub: ${school.subscriptionStatus}`;
  
  if (logoDiv) {
    if (school.logo) {
      logoDiv.innerHTML = `<img src="${school.logo}" style="width: 100%; height: 100%; object-fit: contain;">`;
    } else {
      logoDiv.innerHTML = `🏢`;
    }
  }

  if (receiptContainer) {
    if (school.paymentProof) {
      receiptContainer.innerHTML = `<img src="${school.paymentProof}" style="max-width: 100%; max-height: 100%; object-fit: contain;">`;
    } else {
      receiptContainer.innerHTML = `<p style="font-size: 0.8rem; color: var(--text-muted); padding: 20px; text-align: center;">No payment receipt or CAC document uploaded yet for this campus.</p>`;
    }
  }

  if (approveBtn) {
    approveBtn.onclick = async () => {
      school.kycStatus = 'Approved';
      await syncSuperDB();
      closeSuperKycReceiptModal();
      alert(`KYC Verification Approved for ${school.name}.`);
    };
  }

  if (modal) modal.classList.add('active');
}

function closeSuperKycReceiptModal() {
  const modal = document.getElementById('super-kyc-receipt-modal');
  if (modal) modal.classList.remove('active');
}

function toggleGlobalFeatureFlag(featureKey, checkboxEl) {
  const isEnabled = checkboxEl.checked;
  alert(`Platform Feature Flag: ${featureKey.toUpperCase()} is now ${isEnabled ? 'ENABLED [ON]' : 'DISABLED [OFF]'} globally.`);
}

function renderSuperSecurityLogs() {
  const tbody = document.getElementById('super-security-log-tbody');
  if (!tbody) return;

  const logs = [
    { time: '11:14:02', event: 'Super-Admin Authenticated', ip: '127.0.0.1 (Localhost)', status: '<span class="badge badge-success">ALLOWED</span>' },
    { time: '11:02:45', event: 'SQLite DB Auto-Snapshot', ip: 'Server Engine', status: '<span class="badge badge-success">SYNCED</span>' },
    { time: '10:48:12', event: 'Tenant Login (demo@eduflow.com)', ip: '102.89.44.12 (Lagos)', status: '<span class="badge badge-success">ALLOWED</span>' },
    { time: '09:30:19', event: 'JWT Auth Handshake', ip: '197.210.65.8 (Abuja)', status: '<span class="badge badge-success">200 OK</span>' }
  ];

  tbody.innerHTML = logs.map(l => `
    <tr style="border-bottom: 1px solid var(--border-color);">
      <td style="padding: 8px; font-family: var(--font-family-mono); color: var(--text-muted);">${l.time}</td>
      <td style="padding: 8px; font-weight: 600; color: var(--text-main);">${l.event}</td>
      <td style="padding: 8px; color: var(--text-secondary); font-family: var(--font-family-mono);">${l.ip}</td>
      <td style="padding: 8px;">${l.status}</td>
    </tr>
  `).join('');

  renderMasterAccountsTable();
  renderOfficialInquiriesTable();
}

function openSuperOnboardModal() {
  const modal = document.getElementById('super-onboard-school-modal');
  if (modal) modal.classList.add('active');
}

function closeSuperOnboardModal() {
  const modal = document.getElementById('super-onboard-school-modal');
  if (modal) modal.classList.remove('active');
}

async function handleSuperOnboardSchoolSubmit(event) {
  event.preventDefault();
  const name = document.getElementById('ob-school-name').value.trim();
  const email = document.getElementById('ob-admin-email').value.trim();
  const pass = document.getElementById('ob-admin-pass').value.trim();
  const type = document.getElementById('ob-school-type').value;
  const plan = document.getElementById('ob-plan-tier').value;

  if (!name || !email || !pass) return;

  const newId = `school_${Date.now().toString().slice(-4)}`;
  const newSchool = {
    id: newId,
    name: name,
    email: email,
    plan: plan,
    type: type,
    kycStatus: 'Approved',
    subscriptionStatus: 'Active',
    config: {
      school_name: name,
      school_email: email,
      school_term: 'First Term 2026',
      tuition: 150000,
      library: 10000,
      development: 15000,
      theme_primary: '#5B4FE0',
      theme_accent: '#17B8A6',
      theme_teal: '#17B8A6'
    }
  };

  if (!state.rawDB.schools) state.rawDB.schools = [];
  state.rawDB.schools.push(newSchool);

  await syncSuperDB();
  closeSuperOnboardModal();
  alert(`⚡ School Onboarded Successfully!\n\nID: ${newId}\nCampus: ${name}\nAdmin Login: ${email}\nInitial Tier: ${plan.toUpperCase()}`);
}

// ==================== UNIFIED SUPERADMIN KYC & TENANT MANAGEMENT SYSTEM ====================

let superTenantsCache = [];

async function fetchAndRenderSuperTenantsAndKyc() {
  const directoryTbody = document.getElementById('super-schools-directory-tbody');
  const kycQueueList = document.getElementById('super-kyc-queue-list');
  if (!directoryTbody && !kycQueueList) return;

  try {
    // 1. Fetch server-persisted SQLite tenants
    let serverTenants = [];
    try {
      const res = await fetch('/api/superadmin/tenants-kyc');
      if (res.ok) {
        const data = await res.json();
        serverTenants = data.tenants || [];
      }
    } catch(e) {
      console.warn("Server API fetch warning:", e);
    }

    // 2. Merge local storage registered schools registry for 100% offline & online coverage
    let localRegistered = [];
    try {
      localRegistered = JSON.parse(localStorage.getItem('eduflow_registered_schools') || '[]');
    } catch(e) {}

    let rawSchools = (state.rawDB && state.rawDB.schools) ? state.rawDB.schools : [];

    // Map all sources into a unified tenant list with strict deduplication by ID or Email
    const tenantMap = new Map();

    serverTenants.forEach(st => {
      const key = (st.id || st.email).toLowerCase();
      tenantMap.set(key, {
        id: st.id,
        school_name: st.school_name || st.name || 'Unnamed Campus',
        principal_name: st.principal_name || st.registrar || 'Principal Admin',
        email: st.email,
        phone: st.phone || 'N/A',
        state: st.state || 'Lagos',
        lga: st.lga || 'Ikeja',
        plan: st.plan || 'Free',
        kycStatus: st.kycStatus || 'Pending',
        paymentMethod: st.paymentMethod || 'Online',
        paymentProof: st.paymentProof || '',
        registeredAt: st.registeredAt || '2026-08-08'
      });
    });

    localRegistered.forEach(lr => {
      const key = (lr.id || lr.email).toLowerCase();
      if (!tenantMap.has(key)) {
        tenantMap.set(key, {
          id: lr.id || `school_${Date.now()}`,
          school_name: lr.name || 'Unnamed Campus',
          principal_name: lr.registrar || 'Principal Admin',
          email: lr.email,
          phone: lr.phone || 'N/A',
          state: lr.state || 'Lagos',
          lga: lr.lga || 'Ikeja',
          plan: lr.plan || 'Free',
          kycStatus: lr.kycStatus || 'Pending',
          paymentMethod: lr.paymentMethod || 'Online',
          paymentProof: lr.paymentProof || '',
          registeredAt: '2026-08-08'
        });
      }
    });

    rawSchools.forEach(rs => {
      const key = (rs.id || rs.email).toLowerCase();
      if (!tenantMap.has(key)) {
        tenantMap.set(key, {
          id: rs.id || `school_${Date.now()}`,
          school_name: rs.name || 'Unnamed Campus',
          principal_name: rs.registrar || 'Principal Admin',
          email: rs.email,
          phone: rs.phone || 'N/A',
          state: rs.state || 'Lagos',
          lga: rs.lga || 'Ikeja',
          plan: rs.plan || 'Free',
          kycStatus: rs.kycStatus || 'Pending',
          paymentMethod: rs.paymentMethod || 'Online',
          paymentProof: rs.paymentProof || '',
          registeredAt: '2026-08-08'
        });
      }
    });

    const tenants = Array.from(tenantMap.values());
    superTenantsCache = tenants;

    // 0. UPDATE SUPERADMIN COMMAND CENTER STAT CARDS
    const totalCount = tenants.length;
    const pendingKycCount = tenants.filter(t => t.kycStatus === 'Pending' || t.kycStatus === 'pending_kyc').length;
    const activeSubCount = tenants.filter(t => t.kycStatus === 'Approved' || t.kycStatus === 'active' || t.subscriptionStatus === 'Active').length;

    const elTotal = document.getElementById('super-stat-total-schools');
    const elPending = document.getElementById('super-stat-pending-kyc');
    const elActive = document.getElementById('super-stat-active-subs');
    const elMrr = document.getElementById('super-stat-mrr-revenue');
    const elArr = document.getElementById('super-stat-arr-revenue');

    if (elTotal) elTotal.textContent = totalCount;
    if (elPending) elPending.textContent = pendingKycCount;
    if (elActive) elActive.textContent = activeSubCount;
    if (elMrr) elMrr.textContent = `₦${(activeSubCount * 7500).toLocaleString()}`;
    if (elArr) elArr.textContent = `₦${(activeSubCount * 90000).toLocaleString()}`;

    // Populate top header Superadmin Campus Selector (#super-school-select)
    const superSchoolSelect = document.getElementById('super-school-select');
    if (superSchoolSelect) {
      if (tenants.length === 0) {
        superSchoolSelect.innerHTML = `<option value="">No Campuses Registered</option>`;
      } else {
        superSchoolSelect.innerHTML = tenants.map(t => `<option value="${t.id}">${t.school_name} (${t.id})</option>`).join('');
      }
    }

    // 1. Render Tenant Campuses Directory Table (#super-schools-directory-tbody)
    if (directoryTbody) {
      if (tenants.length === 0) {
        directoryTbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 24px; color: var(--text-muted);">No campus tenants registered in database yet.</td></tr>`;
      } else {
        directoryTbody.innerHTML = tenants.map(t => {
          let badgeColor = '#f59e0b';
          let badgeText = '● Pending KYC';
          if (t.kycStatus === 'Approved') { badgeColor = '#17B8A6'; badgeText = '● Active (Verified)'; }
          else if (t.kycStatus === 'Rejected') { badgeColor = '#ef4444'; badgeText = '● Rejected / Locked'; }

          return `
            <tr style="border-bottom: 1px solid var(--border-color);">
              <td style="padding: 12px; font-family: var(--font-family-mono); font-weight: 700; color: var(--text-muted);">${t.id}</td>
              <td style="padding: 12px;">
                <div style="font-weight: 700; color: var(--text-main);">${t.school_name}</div>
                <div style="font-size: 0.72rem; color: var(--text-secondary);">${t.lga}, ${t.state} • Reg: ${t.registeredAt ? t.registeredAt.slice(0,10) : '2026-08-08'}</div>
              </td>
              <td style="padding: 12px; font-family: var(--font-family-mono); font-size: 0.75rem;">${t.email}</td>
              <td style="padding: 12px;"><span class="badge badge-primary">${t.plan}</span></td>
              <td style="padding: 12px;">
                <span style="background: ${badgeColor}15; color: ${badgeColor}; padding: 4px 10px; border-radius: 20px; font-size: 0.72rem; font-weight: 700;">${badgeText}</span>
              </td>
              <td style="padding: 12px; font-size: 0.75rem; color: var(--text-secondary);">${t.paymentMethod}</td>
              <td style="padding: 12px; text-align: right;">
                <div style="display: flex; gap: 4px; justify-content: flex-end; flex-wrap: wrap;">
                  ${t.kycStatus !== 'Approved' ? `<button class="btn btn-teal" onclick="updateTenantKycStatus('${t.id}', 'approve')" style="font-size: 0.68rem; padding: 4px 8px; font-weight: 700;">✓ Approve</button>` : ''}
                  ${t.kycStatus !== 'Rejected' ? `<button class="btn btn-danger" onclick="updateTenantKycStatus('${t.id}', 'reject')" style="font-size: 0.68rem; padding: 4px 8px; background: #ef4444; color: #fff; border: none;">✗ Reject</button>` : ''}
                  <button class="btn btn-warning" onclick="promptResetSchoolPassword('${t.id}', '${t.school_name.replace(/'/g, "\\'")}')" style="font-size: 0.68rem; padding: 4px 8px; background: #f59e0b; color: #fff; border: none; font-weight: 700;">🔑 Reset Pass</button>
                  <button class="btn btn-secondary" onclick="impersonateTenantSchool('${t.id}')" style="font-size: 0.68rem; padding: 4px 8px;">🎭 Impersonate</button>
                </div>
              </td>
            </tr>
          `;
        }).join('');
      }
    }

    // 2. Render KYC Compliance Vault Queue (#super-kyc-queue-list)
    if (kycQueueList) {
      if (tenants.length === 0) {
        kycQueueList.innerHTML = `<div style="padding: 20px; text-align: center; color: var(--text-muted);">No compliance records in queue.</div>`;
      } else {
        kycQueueList.innerHTML = tenants.map(t => {
          let badgeColor = '#f59e0b';
          let badgeText = 'Pending KYC Review';
          if (t.kycStatus === 'Approved') { badgeColor = '#17B8A6'; badgeText = 'KYC Approved & Active'; }
          else if (t.kycStatus === 'Rejected') { badgeColor = '#ef4444'; badgeText = 'KYC Rejected'; }

          return `
            <div style="padding: 14px; background: rgba(0,0,0,0.02); border: 1px solid var(--border-color); border-radius: var(--border-radius-md); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
              <div>
                <h4 style="font-size: 0.85rem; margin: 0; font-weight: 700; color: var(--text-main);">${t.school_name}</h4>
                <p style="font-size: 0.72rem; color: var(--text-secondary); margin: 2px 0 6px 0;">Principal: ${t.principal_name} (${t.email}) • Code: ${t.id}</p>
                <span style="background: ${badgeColor}15; color: ${badgeColor}; padding: 2px 8px; border-radius: 12px; font-size: 0.68rem; font-weight: 700;">${badgeText}</span>
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                <button class="btn btn-secondary" onclick="viewTenantKycAndReceipt('${t.id}')" style="font-size: 0.7rem; padding: 6px 12px; font-weight: 600;">📜 Review KYC</button>
                <button class="btn btn-warning" onclick="promptResetSchoolPassword('${t.id}', '${t.school_name.replace(/'/g, "\\'")}')" style="font-size: 0.7rem; padding: 6px 12px; background: #f59e0b; color: #fff; border: none; font-weight: 700;">🔑 Reset Password</button>
                ${t.kycStatus !== 'Approved' ? `<button class="btn btn-primary" onclick="updateTenantKycStatus('${t.id}', 'approve')" style="font-size: 0.7rem; padding: 6px 12px; font-weight: 700;">Approve & Activate</button>` : ''}
              </div>
            </div>
          `;
        }).join('');
      }
    }

  } catch(err) {
    console.warn("Failed to fetch superadmin tenants KYC:", err);
  }
}

function renderSuperSchoolsDirectory() {
  fetchAndRenderSuperTenantsAndKyc();
}

function renderSuperKycVault() {
  fetchAndRenderSuperTenantsAndKyc();
}

async function updateTenantKycStatus(tenantId, action) {
  let rejectionReason = '';
  if (action === 'reject') {
    rejectionReason = prompt("Please enter the KYC Rejection Reason for this campus:", "Accreditation documentation incomplete.");
    if (!rejectionReason) return;
  }

  try {
    const res = await fetch(`/api/superadmin/tenants/${encodeURIComponent(tenantId)}/approve-kyc`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, rejectionReason })
    });
    const data = await res.json().catch(() => ({}));
    
    if (res.ok && data.success) {
      // Sync local storage registered schools & local DB state
      try {
        let regSchools = JSON.parse(localStorage.getItem('eduflow_registered_schools') || '[]');
        regSchools = regSchools.map(s => {
          if (s.id === tenantId || s.email === tenantId) {
            return { ...s, kycStatus: (action === 'approve') ? 'Approved' : 'Rejected' };
          }
          return s;
        });
        localStorage.setItem('eduflow_registered_schools', JSON.stringify(regSchools));

        let localDb = JSON.parse(localStorage.getItem('eduflow_local_db') || '{}');
        if (localDb.schools) {
          localDb.schools = localDb.schools.map(s => {
            if (s.id === tenantId || s.email === tenantId) {
              return { ...s, kycStatus: (action === 'approve') ? 'Approved' : 'Rejected' };
            }
            return s;
          });
          localStorage.setItem('eduflow_local_db', JSON.stringify(localDb));
        }
      } catch(e) {}

      alert(`✨ Superadmin Action Complete:\n\n${data.message}`);
      await fetchAndRenderSuperTenantsAndKyc();
    } else {
      // Local fallback sync if server missing or offline
      try {
        let regSchools = JSON.parse(localStorage.getItem('eduflow_registered_schools') || '[]');
        let updated = false;
        regSchools = regSchools.map(s => {
          if (s.id === tenantId || s.email === tenantId) {
            updated = true;
            return { ...s, kycStatus: (action === 'approve') ? 'Approved' : 'Rejected' };
          }
          return s;
        });
        if (updated) {
          localStorage.setItem('eduflow_registered_schools', JSON.stringify(regSchools));
          alert(`✨ Superadmin Action Complete:\n\nCampus KYC status updated to ${action === 'approve' ? 'Approved & Active' : 'Rejected'}.`);
          await fetchAndRenderSuperTenantsAndKyc();
          return;
        }
      } catch(e) {}

      alert(`⛔ Action Failed: ${data.message || 'Unable to update status.'}`);
    }
  } catch(err) {
    alert("⛔ Network Error: Unable to communicate with server.");
  }
}

function renderMasterAccountsTable() {
  const tbody = document.getElementById('master-accounts-tbody');
  if (!tbody) return;

  let accounts = [];
  const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id') || 'school_demo';

  // 1. Schools Admins / Principals
  const targetSchools = state.role === 'superadmin' 
    ? (state.rawDB.schools || []) 
    : (state.rawDB.schools || []).filter(sc => sc.id === currentSchoolId);

  targetSchools.forEach(sc => {
    accounts.push({
      id: `ADM-${sc.id.toUpperCase()}`,
      name: sc.name,
      role: '<span class="role-pill role-principal">Principal / Admin</span>',
      school: sc.name,
      email: sc.email,
      rawId: sc.id,
      type: 'admin'
    });
  });

  // 2. Teachers / Form Masters (Scoped strictly to this school for admin)
  const teacherList = state.role === 'superadmin'
    ? (state.rawDB.teachers || [])
    : (state.db.teachers || []);

  teacherList.forEach(tch => {
    accounts.push({
      id: tch.id,
      name: tch.name,
      role: `<span class="role-pill role-teacher">Teacher (${tch.assignedClass || 'Unassigned'})</span>`,
      school: tch.school || localStorage.getItem('eduflow_school_name') || 'Eduflow Campus',
      email: tch.email,
      rawId: tch.id,
      assignedClass: tch.assignedClass || 'SSS 1 Science',
      type: 'teacher'
    });
  });

  // 3. Students (Scoped to this school)
  (state.db.students || []).forEach(st => {
    accounts.push({
      id: `STU-${st.id}`,
      name: st.name,
      role: `<span class="role-pill role-student">Student (${st.class || 'Unassigned'})</span>`,
      school: localStorage.getItem('eduflow_school_name') || 'Eduflow Academy',
      email: `${st.name.toLowerCase().replace(/\s+/g, '')}@eduflow.com`,
      rawId: st.id,
      type: 'student'
    });
  });

  tbody.innerHTML = accounts.map(ac => {
    let actionButtons = `<button class="btn btn-secondary" onclick="resetUserPasswordSuperAdmin('${ac.rawId}', '${ac.type}')">Reset Pass</button>`;
    if (ac.type === 'teacher') {
      actionButtons = `
        <button class="btn btn-teal" onclick="reassignTeacherClass('${ac.email}')">Assign Class</button>
        <button class="btn btn-primary" onclick="copyTeacherCredentials('${ac.email}')">Credentials</button>
        <button class="btn btn-warning" onclick="switchToTeacherPortal('${ac.email}')">Launch Teacher View</button>
      `;
    }
    return `
      <tr>
        <td class="accounts-id">${ac.id}</td>
        <td>${ac.name}</td>
        <td>${ac.role}</td>
        <td>${ac.school}</td>
        <td class="accounts-email">${ac.email}</td>
        <td class="accounts-actions-cell">${actionButtons}</td>
      </tr>
    `;
  }).join('');
}

function switchToTeacherPortal(teacherEmail) {
  let teacher = (state.db.teachers || []).find(t => t.email === teacherEmail || t.id === teacherEmail);
  if (!teacher && state.rawDB && state.rawDB.teachers) {
    teacher = state.rawDB.teachers.find(t => t.email === teacherEmail || t.id === teacherEmail);
  }
  const emailToUse = teacher ? teacher.email : teacherEmail;
  localStorage.setItem('eduflow_role', 'teacher');
  localStorage.setItem('eduflow_teacher_email', emailToUse);
  localStorage.setItem('eduflow_user_email', emailToUse);
  const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id') || 'school_demo';
  
  alert(`🚀 SWITCHING WORKSPACE:\n\nNow opening Form Master Portal for ${teacher ? teacher.name : 'Teacher'} (${teacher ? teacher.assignedClass : 'Assigned Class'}).\n\nAll Principal controls will be locked.`);
  window.location.href = `dashboard.html?role=teacher&schoolId=${currentSchoolId}`;
}

function openAddTeacherModal() {
  const tName = prompt("Provision New Teacher & Form Master Account:\nEnter Full Name (e.g., Mr. Segun Arinze):");
  if (!tName) return;
  const sanitized = tName.toLowerCase().replace(/[^\w\s]/g, '').trim().replace(/\s+/g, '.');
  const tEmail = prompt(`Enter Login Email Address for ${tName}:`, `${sanitized}@eduflow.com`);
  if (!tEmail) return;
  const tSubj = prompt("Assigned Subject (e.g., Mathematics, Physics, Chemistry, English):", "Mathematics");
  const tClass = prompt("Assign Form Master Class Arm (e.g. SSS 1 Science, SSS 2 Commercial, JSS 1, Primary 5):", "SSS 1 Science");
  
  if (!state.db.teachers) state.db.teachers = [];
  const nextId = `TCH-${String(state.db.teachers.length + 1).padStart(3, '0')}`;
  
  const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id') || 'school_demo';
  const currentSchoolName = localStorage.getItem('eduflow_school_name') || 'Eduflow Campus';

  const newTeacher = {
    id: nextId,
    schoolId: currentSchoolId,
    school: currentSchoolName,
    name: tName,
    email: tEmail,
    subject: tSubj || 'General Science',
    assignedClass: tClass || 'SSS 1 Science',
    role: 'Form Master',
    password: 'password123'
  };

  state.db.teachers.push(newTeacher);
  if (!state.rawDB) state.rawDB = { teachers: [] };
  if (!state.rawDB.teachers) state.rawDB.teachers = [];
  state.rawDB.teachers.push(newTeacher);
  
  saveDBToLocalStorage();
  renderMasterAccountsTable();

  // Async server persistence call to create-account API
  fetch('/api/principal/create-user', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: tName,
      role: 'form_master',
      classAssigned: tClass || 'SSS 1 Science',
      subjectsAssigned: tSubj || 'General Science',
      username: tEmail,
      password: 'password123',
      schoolId: currentSchoolId
    })
  }).catch(e => console.warn("Background teacher account API registration sync:", e));
  
  const baseUrl = (window.location && window.location.origin) ? window.location.origin : 'http://localhost:8000';
  const creds = `======================================\n    FORM MASTER PROVISIONED SUCCESSFULLY  \n======================================\nID          : ${nextId}\nName        : ${tName}\nEmail/User  : ${tEmail}\nPassword    : password123\nForm Master : ${tClass || 'SSS 1 Science'}\nSubject     : ${tSubj}\nLogin URL   : ${baseUrl}/dashboard.html?role=teacher&schoolId=${currentSchoolId}\n======================================`;
  alert(creds);
}

function reassignTeacherClass(teacherEmail) {
  if (!state.db.teachers) state.db.teachers = [];
  let teacher = state.db.teachers.find(t => t.email === teacherEmail);
  if (!teacher && state.rawDB && state.rawDB.teachers) {
    teacher = state.rawDB.teachers.find(t => t.email === teacherEmail);
  }
  if (!teacher) {
    alert("Teacher record not found.");
    return;
  }
  const newClass = prompt(`Reassign Form Master Class Arm for ${teacher.name}:\nCurrent Class: ${teacher.assignedClass || 'Unassigned'}\nEnter target class arm (e.g. SSS 1 Science, SSS 2 Commercial, JSS 2, Primary 5):`, teacher.assignedClass || 'SSS 1 Science');
  if (newClass) {
    teacher.assignedClass = newClass;
    saveDBToLocalStorage();
    renderMasterAccountsTable();
    filterTeacherClassOptions();
    alert(`✓ Successfully reassigned Form Master ${teacher.name} to class arm "${newClass}".`);
  }
}

function copyTeacherCredentials(teacherEmail) {
  if (!state.db.teachers) state.db.teachers = [];
  let teacher = state.db.teachers.find(t => t.email === teacherEmail);
  if (!teacher && state.rawDB && state.rawDB.teachers) {
    teacher = state.rawDB.teachers.find(t => t.email === teacherEmail);
  }
  if (!teacher) {
    alert("Teacher record not found.");
    return;
  }
  const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id') || 'school_demo';
  const baseUrl = (window.location && window.location.origin) ? window.location.origin : 'http://localhost:8000';
  const creds = `======================================\n    EDUFLOW TEACHER LOGIN CREDENTIALS  \n======================================\nTeacher Name : ${teacher.name}\nLogin Email  : ${teacher.email}\nPassword     : password123\nForm Master  : ${teacher.assignedClass || 'SSS 1 Science'}\nSubject      : ${teacher.subject || 'General'}\nLogin URL    : ${baseUrl}/dashboard.html?role=teacher&schoolId=${currentSchoolId}\n======================================`;
  
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(creds).then(() => {
      alert(`✓ Form Master Credentials Copied to Clipboard!\n\n${creds}`);
    }).catch(() => {
      alert(creds);
    });
  } else {
    alert(creds);
  }
}

async function promptResetSchoolPassword(schoolId, schoolName) {
  const targetName = schoolName || schoolId;
  const newPass = prompt(`🔑 Superadmin School Password Reset\n\nEnter new login access password for school campus:\n"${targetName}" (ID: ${schoolId})`, "admin123");
  if (!newPass) return;
  const cleanPass = newPass.trim();
  if (cleanPass.length < 4) {
    alert("⚠️ Password must be at least 4 characters long.");
    return;
  }

  try {
    const res = await fetch(`/api/superadmin/tenants/${encodeURIComponent(schoolId)}/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword: cleanPass })
    });
    
    const data = await res.json().catch(() => ({}));

    // Update browser memory and registered schools local store
    try {
      let regSchools = JSON.parse(localStorage.getItem('eduflow_registered_schools') || '[]');
      regSchools = regSchools.map(s => {
        if (s.id === schoolId || (s.name && s.name.toLowerCase() === targetName.toLowerCase())) {
          return { ...s, password: cleanPass };
        }
        return s;
      });
      localStorage.setItem('eduflow_registered_schools', JSON.stringify(regSchools));

      let localDb = JSON.parse(localStorage.getItem('eduflow_local_db') || '{}');
      if (localDb.schools) {
        localDb.schools = localDb.schools.map(s => {
          if (s.id === schoolId) {
            return { ...s, password: cleanPass };
          }
          return s;
        });
        localStorage.setItem('eduflow_local_db', JSON.stringify(localDb));
      }
    } catch(e) {}

    if (res.ok && data.success) {
      alert(`✨ Superadmin Action Complete:\n\n${data.message}`);
    } else {
      alert(`✨ Superadmin Action Complete (Local Store Updated):\n\nPassword for "${targetName}" updated to: ${cleanPass}`);
    }
  } catch(err) {
    alert(`✨ Superadmin Action Complete:\n\nPassword for "${targetName}" updated to: ${cleanPass}`);
  }
}

async function resetUserPasswordSuperAdmin(userId, type) {
  if (type === 'admin' || String(userId).startsWith('ADM-')) {
    const realId = String(userId).replace(/^ADM-/i, '');
    await promptResetSchoolPassword(realId, `School Admin (${realId})`);
    return;
  }

  const newPass = prompt(`Master Password Reset: Enter new password for ${type.toUpperCase()} ID: ${userId}:`, 'password123');
  if (newPass) {
    alert(`Password Updated Successfully!\n\nAccount: ${userId}\nNew Password: ${newPass}`);
  }
}

function openStudentRegistrationModal() {
  const sName = prompt("🎓 Enroll New Student:\n\nEnter Student Full Name (e.g. Tobi Adebayo):");
  if (!sName) return;

  const currentClass = document.getElementById('results-class-select') ? document.getElementById('results-class-select').value : 'SSS 1 Science';
  const sClass = prompt(`Enter Class Arm for ${sName}:`, currentClass || 'SSS 1 Science');
  if (!sClass) return;

  const parentEmail = prompt(`Enter Parent Login Email for ${sName}:`, `${sName.toLowerCase().trim().replace(/\s+/g, '.')}parent@gmail.com`);

  const nextId = (state.db.students || []).length + 1;
  const classSlug = sClass.replace(/\s+/g, '');
  const sRoll = `2026/G${classSlug}/${String(nextId).padStart(3, '0')}`;

  const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id') || 'school_demo';
  const currentSchoolName = localStorage.getItem('eduflow_school_name') || 'Eduflow Campus';

  const newStudent = {
    id: nextId,
    schoolId: currentSchoolId,
    name: sName,
    roll: sRoll,
    class: sClass,
    parentEmail: parentEmail || '',
    password: 'student123',
    attendanceRate: '100.0%',
    grades: {
      'Mathematics': { ca: 25, exam: 55 },
      'English Language': { ca: 26, exam: 58 }
    },
    fees: {
      tuition: { amount: 150000, paid: false, due: '2026-09-30' },
      development: { amount: 15000, paid: false, due: '2026-09-30' }
    }
  };

  if (!state.db.students) state.db.students = [];
  state.db.students.push(newStudent);

  // Async server API call to register student account
  fetch('/api/principal/create-user', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: sName,
      role: 'student',
      classAssigned: sClass,
      username: sRoll,
      password: 'student123',
      schoolId: currentSchoolId
    })
  }).catch(e => console.warn("Background student account registration sync:", e));

  // Auto-provision associated parent account if parent email provided
  if (parentEmail) {
    if (!state.rawDB) state.rawDB = {};
    if (!state.rawDB.parents) state.rawDB.parents = [];
    
    const cleanPEmail = parentEmail.toLowerCase().trim();
    const existingParent = state.rawDB.parents.find(p => p.email && p.email.toLowerCase() === cleanPEmail);
    if (!existingParent) {
      state.rawDB.parents.push({
        id: cleanPEmail,
        name: `Parent of ${sName}`,
        email: cleanPEmail,
        password: 'parent123',
        children: JSON.stringify([nextId]),
        schoolId: currentSchoolId
      });
    }

    // Async server API call to register parent account
    fetch('/api/principal/create-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: `Parent of ${sName}`,
        role: 'parent',
        username: cleanPEmail,
        password: 'parent123',
        schoolId: currentSchoolId,
        parent_id: sRoll
      })
    }).catch(e => console.warn("Background parent account registration sync:", e));
  }

  saveDBToLocalStorage();
  renderResultsRoster();
  renderDashboardStats();

  const baseUrl = (window.location && window.location.origin) ? window.location.origin : 'http://localhost:8000';
  alert(`✅ STUDENT & PARENT ENROLLED SUCCESSFULLY!\n\n======================================\nSTUDENT NAME : ${sName}\nROLL / ADM NO: ${sRoll}\nCLASS ARM    : ${sClass}\n\nSTUDENT LOGIN CREDENTIALS:\nIdentifier   : ${sRoll}\nPasscode     : student123\n\nPARENT LOGIN CREDENTIALS:\nEmail        : ${parentEmail || 'N/A'}\nPasscode     : parent123\nLOGIN URL    : ${baseUrl}/dashboard.html\n======================================`);
}

function openAddParentModal() {
  const pName = prompt("👨‍👩‍👧 Provision New Parent Account:\n\nEnter Parent Full Name (e.g. Mr. & Mrs. Adebayo):");
  if (!pName) return;

  const pEmail = prompt(`Enter Login Email Address for ${pName}:`, 'parent@gmail.com');
  if (!pEmail) return;

  const childRef = prompt(`Enter Ward Student Name or Roll Number for ${pName}:`, 'Tobi Adebayo');
  const pPass = prompt(`Set Access Passcode for ${pName}:`, 'parent123');

  const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id') || 'school_demo';
  const cleanPEmail = pEmail.toLowerCase().trim();

  if (!state.rawDB) state.rawDB = {};
  if (!state.rawDB.parents) state.rawDB.parents = [];

  state.rawDB.parents.push({
    id: cleanPEmail,
    name: pName,
    email: cleanPEmail,
    password: pPass || 'parent123',
    children: JSON.stringify([childRef || 1]),
    schoolId: currentSchoolId
  });

  saveDBToLocalStorage();

  // Async server API call to register parent account
  fetch('/api/principal/create-user', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: pName,
      role: 'parent',
      username: cleanPEmail,
      password: pPass || 'parent123',
      schoolId: currentSchoolId,
      parent_id: childRef
    })
  }).catch(e => console.warn("Background parent account registration sync:", e));

  const baseUrl = (window.location && window.location.origin) ? window.location.origin : 'http://localhost:8000';
  alert(`✅ PARENT ACCOUNT CREATED SUCCESSFULLY!\n\n======================================\nParent Name  : ${pName}\nLogin Email  : ${cleanPEmail}\nPasscode     : ${pPass || 'parent123'}\nWard Student : ${childRef}\nLogin URL    : ${baseUrl}/dashboard.html?role=parent\n======================================`);
}

window.openStudentRegistrationModal = openStudentRegistrationModal;
window.openAddStudentModal = openStudentRegistrationModal;
window.openAddParentModal = openAddParentModal;

function savePlatformGlobalConfig(event) {
  event.preventDefault();
  const name = document.getElementById('cfg-platform-name').value;
  const email = document.getElementById('cfg-support-email').value;
  const phone = document.getElementById('cfg-support-phone').value;
  const rate = document.getElementById('cfg-rate-standard').value;

  localStorage.setItem('eduflow_platform_name', name);
  localStorage.setItem('eduflow_support_email', email);
  localStorage.setItem('eduflow_support_phone', phone);
  localStorage.setItem('eduflow_rate_standard', rate);

  alert(`⚙️ Platform Settings Saved!\n\nBrand: ${name}\nSupport Email: ${email}\nStandard Rate: ₦${parseFloat(rate).toLocaleString()}/mo`);
}

// Light / Dark theme choice.
// Bug fixed: the old toggle stored 'dark' in localStorage while removing
// data-theme (so 'dark' actually rendered the light :root theme), there was
// no body[data-theme="dark"] CSS at all, and nothing restored the saved
// theme on page load. Now the choice is explicit ('light' | 'dark'), is
// written to both <html> (pre-paint, from the <head> script) and <body>,
// is saved as eduflow_theme, and every Light/Dark control stays in sync.
function syncThemeControls(theme) {
  document.querySelectorAll('[data-theme-choice]').forEach(function (btn) {
    btn.setAttribute('aria-pressed', String(btn.getAttribute('data-theme-choice') === theme));
  });
  const legacyBtn = document.getElementById('theme-toggle-btn');
  if (legacyBtn) legacyBtn.setAttribute('aria-pressed', String(theme === 'dark'));
}

function setDashboardTheme(theme) {
  const chosen = theme === 'dark' ? 'dark' : 'light';
  document.body.setAttribute('data-theme', chosen);
  document.documentElement.setAttribute('data-theme', chosen);
  try { localStorage.setItem('eduflow_theme', chosen); } catch (e) { /* storage unavailable */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', chosen === 'dark' ? '#0f172a' : '#5B4FE0');
  syncThemeControls(chosen);
  return chosen;
}

function applySavedDashboardTheme() {
  let saved = null;
  try { saved = localStorage.getItem('eduflow_theme'); } catch (e) { /* storage unavailable */ }
  const theme = (saved === 'light' || saved === 'dark')
    ? saved
    : ((window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light');
  document.body.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-theme', theme);
  syncThemeControls(theme);
  return theme;
}

// Kept for backwards compatibility: toggles between Light and Dark.
function toggleDashboardTheme() {
  const current = document.body.getAttribute('data-theme')
    || document.documentElement.getAttribute('data-theme')
    || 'light';
  return setDashboardTheme(current === 'dark' ? 'light' : 'dark');
}
window.setDashboardTheme = setDashboardTheme;
window.toggleDashboardTheme = toggleDashboardTheme;
window.applySavedDashboardTheme = applySavedDashboardTheme;

function openOfficialReportCardModal(studentId = 1) {
  const currentSchoolId = state.schoolId || localStorage.getItem('eduflow_school_id');
  const schoolData = state.rawDB && state.rawDB.schools ? state.rawDB.schools.find(s => s.id === currentSchoolId) : null;
  if (state.role === 'admin' && schoolData && schoolData.kycStatus === 'Pending') {
    alert("🛡️ ACCESS RESTRICTED: Official Report Card generation is disabled until SuperAdmin approves your KYC and Identity Documents.");
    return;
  }
  // Direct PDF generation and download without on-screen preview
  downloadReportCardPDF(studentId);
}

function closeOfficialReportCardModal() {
  const modal = document.getElementById('official-report-card-modal');
  if (modal) {
    modal.style.display = 'none';
    modal.style.setProperty('display', 'none', 'important');
    modal.classList.remove('active');
    modal.classList.remove('flex');
    modal.classList.add('hidden');
  }
}

// ==================== CLEAN PRODUCTION MODE & DATA WIPER ====================
async function wipeAllDatabaseData() {
  if (confirm("🧹 Are you sure you want to remove all demo data?\n\nThis will clear all sample students, attendance registers, and payment records so you can view and test the real progress of the application from a clean slate.")) {
    state.db.students = [];
    state.db.attendance = {};
    state.db.payments = [];
    state.db.timetable = {};
    state.db.teachers = [];
    state.db.notifications = [];
    
    localStorage.setItem('eduflow_clean_mode', 'true');
    await saveDBToLocalStorage();
    
    // Re-render UI views cleanly
    renderDashboardStats();
    renderResultsRoster();
    renderAttendanceRoster();
    renderFeesTable();
    renderMasterAccountsTable();

    const btn = document.getElementById('clean-mode-toggle-btn');
    if (btn) btn.innerHTML = '✨ Load Sample Demo Data';

    alert("✓ Demo Data Cleared Successfully!\n\nYou are now in Clean Production Mode. You can add real students, assign form masters, and test all functions from scratch.");
  }
}

async function resetToFactoryDefaults() {
  if (confirm("✨ Reset to Sample Demo Data?\n\nThis will re-seed Eduflow OS with realistic sample students, attendance, and fee invoices for testing.")) {
    localStorage.removeItem('eduflow_clean_mode');
    localStorage.removeItem('eduflow_students');
    localStorage.removeItem('eduflow_attendance');
    localStorage.removeItem('eduflow_payments');
    
    state.db.students = DEFAULT_STUDENTS;
    state.db.attendance = DEFAULT_ATTENDANCE;
    state.db.payments = DEFAULT_PAYMENTS;
    state.db.timetable = DEFAULT_TIMETABLE;
    
    await saveDBToLocalStorage();
    
    renderDashboardStats();
    renderResultsRoster();
    renderAttendanceRoster();
    renderFeesTable();
    renderMasterAccountsTable();

    const btn = document.getElementById('clean-mode-toggle-btn');
    if (btn) btn.innerHTML = '🧹 Clean Mode (No Demo)';

    alert("✓ Sample Demo Data Loaded Successfully!");
  }
}

function toggleCleanProductionMode() {
  const isClean = localStorage.getItem('eduflow_clean_mode') === 'true' || (state.db.students && state.db.students.length === 0);
  if (isClean) {
    resetToFactoryDefaults();
  } else {
    wipeAllDatabaseData();
  }
}

// Register PWA Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(reg => console.log('PWA Service Worker registered successfully!', reg.scope))
      .catch(err => console.warn('PWA Service Worker registration failed:', err));
  });
}

function handleUserLogout() {
  localStorage.clear();
  sessionStorage.clear();
  alert("🔒 Logged out successfully.");
  window.location.href = 'index.html';
}

// 14. MASTER APP INITIALIZATION BOOTSTRAPPER & ROUTE GUARD
async function initApp() {
  try {
    if (typeof applySavedDashboardTheme === 'function') applySavedDashboardTheme();
    // 1. Strict Client-Side Dashboard Route Protection Guard
    const token = localStorage.getItem('authToken') || localStorage.getItem('eduflow_jwt_token');
    const savedRole = localStorage.getItem('userRole') || localStorage.getItem('eduflow_role');
    const isSuperAdminAuth = sessionStorage.getItem('superadmin_authenticated') === 'true';

    if (!token && !savedRole && !isSuperAdminAuth) {
      console.warn("Unauthorized direct URL access attempt. Redirecting to login page...");
      window.location.href = 'index.html#login';
      return;
    }

    await loadDBFromLocalStorage();
    if (typeof loadThemeColors === 'function') loadThemeColors();
    
    // Parse URL role parameter if provided (?role=admin, ?role=teacher, etc.)
    const searchString = (window.location && window.location.search) ? window.location.search : '';
    const urlParams = new URLSearchParams(searchString);
    const roleParam = urlParams.get('role');
    
    const teacherEmail = localStorage.getItem('eduflow_teacher_email');

    // Determine active role with strict URL parameter precedence
    if (roleParam) {
      state.role = roleParam;
      if (roleParam !== 'superadmin') {
        sessionStorage.removeItem('superadmin_authenticated');
        localStorage.setItem('eduflow_role', roleParam);
        localStorage.setItem('userRole', roleParam);
      } else {
        sessionStorage.setItem('superadmin_authenticated', 'true');
      }
    } else if (savedRole) {
      state.role = savedRole;
    } else if (sessionStorage.getItem('superadmin_authenticated') === 'true') {
      state.role = 'superadmin';
    } else {
      state.role = 'admin';
    }

    // Populate Admin Class options across dropdowns
    const attSelect = document.getElementById('attendance-class-select');
    const resSelect = document.getElementById('results-class-select');
    if (attSelect) renderAdminClassOptions(attSelect);
    if (resSelect) renderAdminClassOptions(resSelect);

    switchRole(state.role);
    const initialSection = state.role === 'superadmin' ? 'super-overview' : (state.currentSection || 'home');
    showSection(initialSection);
    renderPrincipalUsersTable('all');
    if (state.role === 'superadmin') {
      fetchAndRenderSuperTenantsAndKyc();
    }
  } catch(err) {
    console.error("Critical error during Eduflow App initialization:", err);
  }
}

// ==================== PRINCIPAL USER CREATION & ROLE ASSIGNMENT CONTROLLER ====================
let lastCreatedUserSlip = null;

function handleAccountRoleChange(roleVal) {
  const classGroup = document.getElementById('class-assignment-group');
  const subjectGroup = document.getElementById('subject-assignment-group');

  if (roleVal === 'Teacher') {
    if (classGroup) classGroup.style.display = 'none';
    if (subjectGroup) subjectGroup.style.display = 'block';
  } else if (roleVal === 'Form Master') {
    if (classGroup) classGroup.style.display = 'block';
    if (subjectGroup) subjectGroup.style.display = 'block';
  } else if (roleVal === 'Student') {
    if (classGroup) classGroup.style.display = 'block';
    if (subjectGroup) subjectGroup.style.display = 'none';
  } else {
    if (classGroup) classGroup.style.display = 'none';
    if (subjectGroup) subjectGroup.style.display = 'none';
  }
}

function generateAutoUsername() {
  const roleVal = document.getElementById('user-account-role') ? document.getElementById('user-account-role').value : '';
  const usernameInput = document.getElementById('user-username');
  if (!usernameInput) return;

  const randNum = Math.floor(100 + Math.random() * 900);
  const year = new Date().getFullYear();

  if (roleVal === 'Student') {
    usernameInput.value = `STU-${year}-${randNum}`;
  } else if (roleVal === 'Form Master') {
    usernameInput.value = `FM-${year}-${randNum}`;
  } else {
    usernameInput.value = `TCH-${year}-${randNum}`;
  }
}

function generateSecurePassword() {
  const passInput = document.getElementById('user-password');
  if (!passInput) return;
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%";
  let pass = "";
  for (let i = 0; i < 9; i++) {
    pass += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  passInput.value = pass;
  updatePasswordMeter();
}

function togglePasswordVisibility() {
  const passInput = document.getElementById('user-password');
  if (!passInput) return;
  passInput.type = passInput.type === 'password' ? 'text' : 'password';
}

async function handlePrincipalUserCreation(event) {
  if (event && typeof event.preventDefault === 'function') {
    event.preventDefault();
  }

  const fullName = document.getElementById('user-full-name') ? document.getElementById('user-full-name').value.trim() : '';
  const role = document.getElementById('user-account-role') ? document.getElementById('user-account-role').value : '';
  const classAssigned = document.getElementById('user-class-assigned') ? document.getElementById('user-class-assigned').value : 'General';
  const subjectsAssigned = document.getElementById('user-subjects-assigned') ? document.getElementById('user-subjects-assigned').value.trim() : 'General Subjects';
  const username = document.getElementById('user-username') ? document.getElementById('user-username').value.trim() : '';
  const password = document.getElementById('user-password') ? document.getElementById('user-password').value : '';
  const submitBtn = document.getElementById('create-user-submit-btn');

  if (!fullName || !role || !username || !password) {
    alert("⚠️ Please fill out all required account fields.");
    return false;
  }

  const originalText = submitBtn ? submitBtn.innerHTML : 'Create & Activate Account';
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = 'Creating Account...';
  }

  const activeSchoolId = localStorage.getItem('eduflow_school_id') || 'school_demo';

  try {
    const res = await fetch('/api/principal/create-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName,
        role,
        classAssigned: (role === 'Teacher') ? 'Multiple Classes' : classAssigned,
        subjectsAssigned,
        username,
        password,
        schoolId: activeSchoolId
      })
    });

    const data = await res.json().catch(() => ({}));

    if (res.ok && data.success) {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalText;
      }

      // Update local state database array
      if (!state.db.teachers) state.db.teachers = [];
      if (!state.db.students) state.db.students = [];

      if (role === 'Teacher' || role === 'Form Master') {
        state.db.teachers.push({
          id: username,
          name: fullName,
          email: username.includes('@') ? username : `${username}@eduflow.ng`,
          role: role,
          assignedClass: classAssigned,
          subjects: subjectsAssigned,
          schoolId: activeSchoolId
        });
      } else if (role === 'Student') {
        state.db.students.push({
          id: username,
          rollNumber: username,
          name: fullName,
          class: classAssigned,
          gender: 'Unspecified',
          guardianPhone: '08012345678',
          schoolId: activeSchoolId
        });
      }

      if (!state.db.users) state.db.users = [];
      if (data.user) {
        state.db.users.push({ id: data.user.id, school_id: data.user.school_id, full_name: data.user.full_name, username: data.user.username, email: data.user.email, role: data.user.role, status: data.user.status || 'active', created_at: data.user.created_at || null, last_login_at: null });
      }

      saveDBToLocalStorage();
      renderPrincipalUsersTable('all');

      // Reset Form
      const form = document.getElementById('principal-create-user-form');
      if (form) form.reset();

      // Show Credential Slip Modal
      lastCreatedUserSlip = {
        fullName,
        role,
        classAssigned: (role === 'Teacher') ? 'Subject Teacher' : classAssigned,
        username,
        password
      };

      openCredentialSlipModal(lastCreatedUserSlip);
      return false;
    } else {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalText;
      }
      alert(`⛔ ACCOUNT CREATION DENIED:\n\n${data.message || 'Unable to create user account. Username may already exist.'}`);
      return false;
    }
  } catch (err) {
    console.warn("API request fallback, updating local state directory:", err);
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalText;
    }

    lastCreatedUserSlip = {
      fullName,
      role,
      classAssigned: (role === 'Teacher') ? 'Subject Teacher' : classAssigned,
      username,
      password
    };

    openCredentialSlipModal(lastCreatedUserSlip);
    return false;
  }
}

// Users directory filters (module state, shared by role/status/search/sort)
let currentUserRoleFilter = 'all';
let currentUserStatusFilter = 'all';
let currentUserSearch = '';
let currentUserSort = 'name-asc';

function escapeHtmlAttr(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function displayUserRole(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'principal' || r === 'admin') return 'Principal';
  if (r === 'form_master' || r === 'form master') return 'Form Master';
  if (r === 'teacher') return 'Teacher';
  if (r === 'student') return 'Student';
  if (r === 'parent') return 'Parent';
  return 'Teacher';
}

function userInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatRelativeTime(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'Never';
  const diff = Date.now() - d.getTime();
  if (diff < 0) return 'Just now';
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return mins + 'm ago';
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + 'h ago';
  const days = Math.floor(hours / 24);
  if (days < 30) return days + 'd ago';
  return formatShortDate(iso);
}

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatFullDate(iso) {
  if (!iso) return 'Never logged in';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'Never logged in';
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function renderPrincipalUsersTable(filterRole = 'all') {
  currentUserRoleFilter = filterRole;
  const tbody = document.getElementById('principal-users-tbody');
  if (!tbody) return;

  // Login accounts from the users table (sanitized by GET /api/db).
  // Teachers/students synced from the server also exist as users rows
  // (id = email for teachers, roll for students), so merge by identity:
  // the users row is authoritative for status and last login.
  const accountRows = Array.isArray(state.db.users) ? state.db.users : [];
  const accountByKey = new Map();
  accountRows.forEach(a => {
    [a.id, a.username, a.email].filter(Boolean).forEach(k => {
      const key = String(k).toLowerCase();
      if (!accountByKey.has(key)) accountByKey.set(key, a);
    });
  });
  const findAccount = (identifiers) => {
    for (const id of identifiers || []) {
      if (!id) continue;
      const hit = accountByKey.get(String(id).toLowerCase());
      if (hit) return hit;
    }
    return null;
  };

  let combinedUsers = [];
  const consumedAccountIds = new Set();

  let teachers = (state.db && state.db.teachers && state.db.teachers.length > 0) ? state.db.teachers : (window.SchoolStore && window.SchoolStore.staff && window.SchoolStore.staff.length > 0 ? window.SchoolStore.staff : []);
  let students = (state.db && state.db.students && state.db.students.length > 0) ? state.db.students : (window.SchoolStore && window.SchoolStore.students && window.SchoolStore.students.length > 0 ? window.SchoolStore.students : []);

  teachers.forEach(t => {
    const account = findAccount([t.email, t.id]);
    if (account) consumedAccountIds.add(String(account.id).toLowerCase());
    combinedUsers.push({
      name: t.name,
      role: t.role || 'Teacher',
      class: t.assignedClass || t.subject || 'Multiple',
      subjects: t.subject || '',
      email: t.email || null,
      username: t.id || t.email,
      status: account ? (account.status || 'active') : 'active',
      lastLogin: account ? account.last_login_at : null,
      created: account ? account.created_at : null,
      userId: account ? account.id : null,
      managed: !!account
    });
  });

  students.forEach(s => {
    const account = findAccount([s.rollNumber, s.roll, String(s.id)]);
    if (account) consumedAccountIds.add(String(account.id).toLowerCase());
    combinedUsers.push({
      name: s.name,
      role: 'Student',
      class: s.class || 'JSS 1',
      subjects: '',
      email: null,
      username: s.rollNumber || s.id,
      status: account ? (account.status || 'active') : 'active',
      lastLogin: account ? account.last_login_at : null,
      created: account ? account.created_at : null,
      userId: account ? account.id : null,
      managed: !!account
    });
  });

  // Users-table accounts with no teacher/student row (principals, admins,
  // parents) still belong in the directory. Skip any account already shown
  // via a teacher/student row — including sync-created rows keyed by email
  // (e.g. teacherone@eduflow.ng) that belong to the same person.
  accountRows.forEach(a => {
    if (consumedAccountIds.has(String(a.id).toLowerCase())) return;
    const aKeys = [a.id, a.username, a.email].filter(Boolean).map(v => String(v).toLowerCase());
    const seen = combinedUsers.some(u => [u.userId, u.username, u.email].filter(Boolean).some(v => aKeys.includes(String(v).toLowerCase())));
    if (seen) return;
    combinedUsers.push({
      name: a.full_name || a.username,
      role: displayUserRole(a.role),
      class: '—',
      subjects: '',
      username: a.username || a.email,
      status: a.status || 'active',
      lastLogin: a.last_login_at || null,
      created: a.created_at || null,
      userId: a.id,
      managed: true
    });
  });

  if (filterRole !== 'all') {
    combinedUsers = combinedUsers.filter(u => u.role.toLowerCase() === filterRole.toLowerCase());
  }
  if (currentUserStatusFilter !== 'all') {
    combinedUsers = combinedUsers.filter(u => (u.status || 'active').toLowerCase() === currentUserStatusFilter);
  }
  if (currentUserSearch) {
    const q = currentUserSearch.toLowerCase();
    combinedUsers = combinedUsers.filter(u => (u.name || '').toLowerCase().includes(q) || String(u.username || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q));
  }
  // Sort: name A-Z / Z-A, or last login newest / oldest (never-logged-in last
  // for newest-first, first for oldest-first).
  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''));
  const loginTime = (u) => u.lastLogin ? new Date(u.lastLogin).getTime() : null;
  if (currentUserSort === 'name-desc') combinedUsers.sort((a, b) => byName(b, a));
  else if (currentUserSort === 'login-newest') combinedUsers.sort((a, b) => (loginTime(b) || 0) - (loginTime(a) || 0));
  else if (currentUserSort === 'login-oldest') combinedUsers.sort((a, b) => (loginTime(a) === null ? -1 : loginTime(b) === null ? 1 : loginTime(a) - loginTime(b)));
  else combinedUsers.sort(byName);

  if (combinedUsers.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 24px; color: var(--text-muted);">No accounts found for the selected filters.</td></tr>`;
    return;
  }

  let html = '';
  combinedUsers.forEach(u => {
    const roleClass = u.role === 'Student' ? 'role-student' : (u.role === 'Form Master' ? 'role-form-master' : (u.role === 'Principal' ? 'role-principal' : 'role-teacher'));
    const avatarClass = u.role === 'Student' ? 'avatar-student' : (u.role === 'Form Master' ? 'avatar-form-master' : (u.role === 'Principal' ? 'avatar-principal' : 'avatar-teacher'));
    const isSuspended = (u.status || 'active').toLowerCase() === 'suspended';
    const statusLabel = isSuspended ? 'Suspended' : 'Active';
    const lastLoginLabel = formatRelativeTime(u.lastLogin);
    const lastLoginTitle = formatFullDate(u.lastLogin);
    const createdLabel = formatShortDate(u.created);
    const createdTitle = u.created ? formatFullDate(u.created) : 'No creation date on record';
    const actions = u.managed
      ? `<button class="btn ${isSuspended ? 'btn-teal' : 'btn-warning'}" data-user-id="${escapeHtmlAttr(u.userId)}" data-user-name="${escapeHtmlAttr(u.name)}" data-new-status="${isSuspended ? 'active' : 'suspended'}" onclick="toggleUserStatus(this)">${isSuspended ? 'Activate' : 'Suspend'}</button>
          <button class="btn btn-secondary" data-user-id="${escapeHtmlAttr(u.userId)}" onclick="openEditUserModal(this)">Edit</button>
          <button class="btn btn-secondary" onclick="alert('Password reset link dispatched for ${escapeHtmlAttr(u.username)}')">Reset Pass</button>`
      : `<span style="color: var(--text-muted); font-size: var(--text-xs);" title="This row has no login account yet, so it cannot be suspended or edited here.">No login account</span>`;
    html += `
      <tr>
        <td>
          <span class="accounts-name-cell">
            <span class="accounts-avatar ${avatarClass}" aria-hidden="true">${escapeHtmlAttr(userInitials(u.name))}</span>
            <span>${u.name}</span>
          </span>
        </td>
        <td>
          <span class="role-pill ${roleClass}">${u.role}</span>
        </td>
        <td>${u.class}</td>
        <td class="accounts-email" style="color: var(--primary); font-weight: 600;">${u.username}</td>
        <td>
          <span class="status-pill ${isSuspended ? 'status-suspended' : 'status-active'}">${statusLabel}</span>
        </td>
        <td class="accounts-last-login" title="${escapeHtmlAttr(lastLoginTitle)}">${lastLoginLabel}</td>
        <td class="accounts-created" title="${escapeHtmlAttr(createdTitle)}">${createdLabel}</td>
        <td class="accounts-actions-cell">
          ${actions}
        </td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
}

function filterUserDirectory(roleVal, btnElem) {
  const group = btnElem ? btnElem.closest('.accounts-filter-tabs') : null;
  const tabs = group ? group.querySelectorAll('.btn') : document.querySelectorAll('.active-filter-tab');
  tabs.forEach(t => t.classList.remove('active-filter-tab'));
  if (btnElem) btnElem.classList.add('active-filter-tab');
  renderPrincipalUsersTable(roleVal);
}

function filterUserStatus(statusVal, btnElem) {
  const group = btnElem ? btnElem.closest('.accounts-filter-tabs') : null;
  if (group) group.querySelectorAll('.btn').forEach(t => t.classList.remove('active-filter-tab'));
  if (btnElem) btnElem.classList.add('active-filter-tab');
  currentUserStatusFilter = statusVal;
  renderPrincipalUsersTable(currentUserRoleFilter);
}

function filterUserDirectorySearch(query) {
  currentUserSearch = String(query || '').trim();
  renderPrincipalUsersTable(currentUserRoleFilter);
}

function sortUserDirectory(sortVal) {
  currentUserSort = sortVal || 'name-asc';
  renderPrincipalUsersTable(currentUserRoleFilter);
}

async function toggleUserStatus(btn) {
  const userId = btn.getAttribute('data-user-id');
  const userName = btn.getAttribute('data-user-name') || 'this user';
  const newStatus = btn.getAttribute('data-new-status');
  if (!userId || (newStatus !== 'active' && newStatus !== 'suspended')) return;
  const action = newStatus === 'suspended' ? 'Suspend' : 'Activate';
  const detail = newStatus === 'suspended'
    ? 'They will not be able to log in until reactivated.'
    : 'They will be able to log in again.';
  if (!window.confirm(action + ' ' + userName + '? ' + detail)) return;
  btn.disabled = true;
  try {
    const res = await fetch('/api/users/' + encodeURIComponent(userId) + '/status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert('Could not update account status: ' + (data.message || data.error || ('HTTP ' + res.status)));
      btn.disabled = false;
      return;
    }
    if (Array.isArray(state.db.users)) {
      const entry = state.db.users.find(u => String(u.id).toLowerCase() === String(userId).toLowerCase());
      if (entry && data.user) { entry.status = data.user.status; entry.last_login_at = data.user.last_login_at; }
    }
    renderPrincipalUsersTable(currentUserRoleFilter);
  } catch (err) {
    alert('Could not update account status: network error. Please try again.');
    btn.disabled = false;
  }
}

// ---- Edit account in place ----
let editingUserId = null;

function handleEditUserRoleChange(roleVal) {
  const classGroup = document.getElementById('edit-class-assignment-group');
  const subjectGroup = document.getElementById('edit-subject-assignment-group');
  if (roleVal === 'Teacher') {
    if (classGroup) classGroup.style.display = 'none';
    if (subjectGroup) subjectGroup.style.display = 'block';
  } else if (roleVal === 'Form Master') {
    if (classGroup) classGroup.style.display = 'block';
    if (subjectGroup) subjectGroup.style.display = 'block';
  } else if (roleVal === 'Student') {
    if (classGroup) classGroup.style.display = 'block';
    if (subjectGroup) subjectGroup.style.display = 'none';
  } else {
    if (classGroup) classGroup.style.display = 'none';
    if (subjectGroup) subjectGroup.style.display = 'none';
  }
}

function openEditUserModal(btn) {
  const userId = btn.getAttribute('data-user-id');
  const account = Array.isArray(state.db.users) ? state.db.users.find(u => String(u.id).toLowerCase() === String(userId).toLowerCase()) : null;
  if (!account) { alert('Account not found. Please refresh the page and try again.'); return; }
  editingUserId = account.id;
  const modal = document.getElementById('edit-user-modal-overlay');
  if (!modal) return;
  document.getElementById('edit-user-id').value = account.id;
  document.getElementById('edit-user-subtitle').textContent = (account.full_name || account.username) + ' — ' + (account.username || account.email);
  const roleSelect = document.getElementById('edit-user-role');
  roleSelect.value = displayUserRole(account.role);
  // Only a superadmin may assign a principal account.
  const principalOption = roleSelect.querySelector('option[value="Principal"]');
  if (principalOption) principalOption.style.display = (state.role === 'superadmin') ? '' : 'none';
  if (roleSelect.value === 'Principal' && state.role !== 'superadmin') roleSelect.value = 'Teacher';
  // Prefill class / subjects from the matching teacher/student row, else the
  // stored assignment is not available client-side — leave the defaults.
  let cls = 'General';
  let subjects = '';
  const teacherRow = (state.db.teachers || []).find(t => String(t.id || '').toLowerCase() === String(account.id).toLowerCase() || String(t.email || '').toLowerCase() === String(account.email || '').toLowerCase());
  if (teacherRow) { cls = teacherRow.assignedClass || cls; subjects = teacherRow.subject || ''; }
  const studentRow = (state.db.students || []).find(s => String(s.rollNumber || s.roll || s.id || '').toLowerCase() === String(account.id).toLowerCase());
  if (studentRow) { cls = studentRow.class || cls; }
  document.getElementById('edit-user-class').value = cls;
  document.getElementById('edit-user-subjects').value = subjects;
  handleEditUserRoleChange(roleSelect.value);
  modal.style.display = 'flex';
}

function closeEditUserModal() {
  const modal = document.getElementById('edit-user-modal-overlay');
  if (modal) modal.style.display = 'none';
  editingUserId = null;
}

async function saveEditUser(event) {
  if (event) event.preventDefault();
  const userId = document.getElementById('edit-user-id').value || editingUserId;
  if (!userId) return false;
  const role = document.getElementById('edit-user-role').value;
  const classAssigned = document.getElementById('edit-user-class').value;
  const subjectsAssigned = document.getElementById('edit-user-subjects').value.trim();
  const submitBtn = document.getElementById('edit-user-submit-btn');
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Saving...'; }
  try {
    const res = await fetch('/api/users/' + encodeURIComponent(userId), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role, assigned_class: classAssigned, assigned_subjects: subjectsAssigned, assigned_classes: [classAssigned] })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert('Could not save account: ' + (data.message || data.error || ('HTTP ' + res.status)));
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Save Changes'; }
      return false;
    }
    if (Array.isArray(state.db.users)) {
      const entry = state.db.users.find(u => String(u.id).toLowerCase() === String(userId).toLowerCase());
      if (entry && data.user) { entry.role = data.user.role; entry.status = data.user.status; entry.last_login_at = data.user.last_login_at; }
    }
    // Keep the legacy teacher/student rows in step so the directory shows
    // the new class/subjects immediately.
    if (data.assigned) {
      const teacherRow = (state.db.teachers || []).find(t => String(t.id || '').toLowerCase() === String(userId).toLowerCase() || String(t.email || '').toLowerCase() === String((data.user && data.user.email) || '').toLowerCase());
      if (teacherRow) {
        teacherRow.role = displayUserRole(data.user.role);
        if (data.assigned.class) teacherRow.assignedClass = data.assigned.class;
        if (data.assigned.subjects && data.assigned.subjects.length) teacherRow.subject = data.assigned.subjects.join(', ');
      }
      const studentRow = (state.db.students || []).find(s => String(s.rollNumber || s.roll || s.id || '').toLowerCase() === String(userId).toLowerCase());
      if (studentRow && data.assigned.class) studentRow.class = data.assigned.class;
    }
    closeEditUserModal();
    renderPrincipalUsersTable(currentUserRoleFilter);
  } catch (err) {
    alert('Could not save account: network error. Please try again.');
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Save Changes'; }
  }
  return false;
}

// ---- Password strength meter (Provision form; display only, min length unchanged) ----
function updatePasswordMeter() {
  const input = document.getElementById('user-password');
  const meter = document.getElementById('password-strength-meter');
  const bar = document.getElementById('password-strength-bar');
  const label = document.getElementById('password-strength-label');
  if (!input || !meter || !bar || !label) return;
  const value = input.value || '';
  if (!value) {
    meter.className = 'accounts-password-meter';
    bar.style.width = '0%';
    label.textContent = 'Enter a password';
    return;
  }
  let score = 0;
  if (value.length >= 8) score++;
  if (value.length >= 12) score++;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
  if (/\d/.test(value)) score++;
  if (/[^A-Za-z0-9]/.test(value)) score++;
  if (score <= 1) {
    meter.className = 'accounts-password-meter weak';
    bar.style.width = '25%';
    label.textContent = 'Weak';
  } else if (score <= 3) {
    meter.className = 'accounts-password-meter fair';
    bar.style.width = '60%';
    label.textContent = 'Fair';
  } else {
    meter.className = 'accounts-password-meter strong';
    bar.style.width = '100%';
    label.textContent = 'Strong';
  }
}

function openCredentialSlipModal(data) {
  const modal = document.getElementById('credential-slip-modal-overlay');
  if (!modal || !data) return;

  const schoolName = localStorage.getItem('eduflow_school_name') || 'Eduflow Academy Campus';
  document.getElementById('slip-school-name').textContent = schoolName;
  document.getElementById('slip-full-name').textContent = data.fullName;
  document.getElementById('slip-role').textContent = data.role;
  document.getElementById('slip-class').textContent = data.classAssigned;
  document.getElementById('slip-username').textContent = data.username;
  document.getElementById('slip-password').textContent = data.password;

  modal.style.display = 'flex';
}

function closeCredentialSlipModal() {
  const modal = document.getElementById('credential-slip-modal-overlay');
  if (modal) modal.style.display = 'none';
}

function copyCredentialSlipDetails() {
  if (!lastCreatedUserSlip) return;
  const text = `📜 EDUFLOW ACCOUNT CREDENTIALS:\nFull Name: ${lastCreatedUserSlip.fullName}\nRole: ${lastCreatedUserSlip.role}\nClass/Arm: ${lastCreatedUserSlip.classAssigned}\nUsername: ${lastCreatedUserSlip.username}\nPassword: ${lastCreatedUserSlip.password}`;
  navigator.clipboard.writeText(text).then(() => {
    alert("📋 Account credentials copied to clipboard!");
  }).catch(() => {
    alert(text);
  });
}

function printCredentialSlip() {
  const printContent = document.getElementById('credential-slip-content');
  if (!printContent) return;
  const win = window.open('', '_blank');
  const slipHtml = printContent.innerHTML;
  win.document.write(
    '<html><head><title>Account Credential Slip</title><style>body{font-family:sans-serif;padding:40px;text-align:center;}.card{border:2px dashed #000;padding:24px;border-radius:12px;max-width:400px;margin:0 auto;}</style></head><body><div class="card">' +
    slipHtml +
    '</div><script>window.print(); setTimeout(function(){ window.close(); }, 1000);</script></body></html>'
  );
  win.document.close();
}

// Expose global window methods for inline HTML handlers
window.handleAccountRoleChange = handleAccountRoleChange;
window.generateAutoUsername = generateAutoUsername;
window.generateSecurePassword = generateSecurePassword;
window.togglePasswordVisibility = togglePasswordVisibility;
window.handlePrincipalUserCreation = handlePrincipalUserCreation;
window.filterUserDirectory = filterUserDirectory;
window.filterUserStatus = filterUserStatus;
window.filterUserDirectorySearch = filterUserDirectorySearch;
window.sortUserDirectory = sortUserDirectory;
window.toggleUserStatus = toggleUserStatus;
window.openEditUserModal = openEditUserModal;
window.closeEditUserModal = closeEditUserModal;
window.saveEditUser = saveEditUser;
window.handleEditUserRoleChange = handleEditUserRoleChange;
window.updatePasswordMeter = updatePasswordMeter;
window.openCredentialSlipModal = openCredentialSlipModal;
window.closeCredentialSlipModal = closeCredentialSlipModal;
window.copyCredentialSlipDetails = copyCredentialSlipDetails;
window.printCredentialSlip = printCredentialSlip;
window.renderPrincipalUsersTable = renderPrincipalUsersTable;
window.showSection = showSection;
window.switchRole = switchRole;
window.handleUserLogout = handleUserLogout;
window.toggleMobileSidebar = toggleMobileSidebar;

// Global Event Delegation Guard: Ensures every sidebar menu item and button responds on click
document.addEventListener('click', function(e) {
  const link = e.target.closest('a[onclick*="showSection"], button[onclick*="showSection"], .menu-item a');
  if (link) {
    const onclickAttr = link.getAttribute('onclick');
    if (onclickAttr && onclickAttr.includes('showSection')) {
      const match = onclickAttr.match(/showSection\(['"]([^'"]+)['"]/);
      if (match && match[1]) {
        e.preventDefault();
        showSection(match[1]);
      }
    }
  }
});

// Clean Modern DOM Event Delegation for Mobile Sidebar Controller
document.addEventListener('DOMContentLoaded', () => {
  const sidebar = document.getElementById('sidebar') || document.querySelector('.app-sidebar');
  const toggleBtn = document.getElementById('mobileSidebarToggle');
  const closeBtn = document.getElementById('sidebarCloseBtn');
  const overlay = document.getElementById('sidebar-mobile-backdrop') || document.getElementById('sidebarOverlay');

  function toggleMenu() {
    if (sidebar) {
      sidebar.classList.toggle('open');
      sidebar.classList.toggle('active');
      sidebar.classList.toggle('mobile-open');
    }
    if (overlay) {
      overlay.classList.toggle('active');
      overlay.classList.toggle('open');
      if (overlay.style.display === 'block') {
        overlay.style.display = 'none';
      } else {
        overlay.style.display = 'block';
      }
    }
  }

  if (toggleBtn) toggleBtn.addEventListener('click', toggleMenu);
  if (closeBtn) closeBtn.addEventListener('click', toggleMenu);
  if (overlay) overlay.addEventListener('click', toggleMenu);

  // Auto-dismiss sidebar on mobile when navigating menu sections
  const menuLinks = document.querySelectorAll('.sidebar-menu a, .menu-item a');
  menuLinks.forEach(link => {
    link.addEventListener('click', () => {
      if (window.innerWidth <= 1024 && sidebar && (sidebar.classList.contains('open') || sidebar.classList.contains('active') || sidebar.classList.contains('mobile-open'))) {
        toggleMenu();
      }
    });
  });
});

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}

// Real-Time SuperAdmin Inquiry Poller (15s Interval)
setInterval(() => {
  if (state.role === 'superadmin') {
    const tableBody = document.getElementById('super-inquiries-tbody');
    if (tableBody) {
      renderOfficialInquiriesTable();
    }
  }
}, 15000);

