'use strict';

const adminViews = {
  'admin-home': { label: 'Overview', icon: 'grid' },
  accounts: { label: 'Staff accounts', icon: 'users' },
  assignments: { label: 'Teaching assignments', icon: 'classes' },
  periods: { label: 'Grading periods', icon: 'calendar' },
  audit: { label: 'Audit log', icon: 'file' },
};

const demoAccounts = [
  { name: 'Sam Dela Cruz', role: 'Administrator', handle: 'sam.delacruz', active: true },
  { name: 'Maria Reyes', role: 'Teacher / adviser', handle: 'maria.reyes', active: true },
  { name: 'Paolo Villanueva', role: 'Subject teacher', handle: 'paolo.villanueva', active: true },
  { name: 'Lina Santiago', role: 'Subject teacher', handle: 'lina.santiago', active: false },
];

const demoAssignments = [1, 1, 1];
const demoTerms = [
  { number: 1, open: false },
  { number: 2, open: true },
];

const demoAudit = [
  { action: 'Term opened', target: 'Term 2', detail: '', time: 'Sample activity' },
  { action: 'Account locked', target: 'Lina Santiago', detail: 'Staff access review', time: 'Sample activity' },
];

function termIsOpen(number = state.term) {
  return demoTerms.find(term => term.number === number).open;
}

function adminOverview() {
  const open = demoTerms.filter(term => term.open).length;
  const locked = demoAccounts.filter(account => !account.active).length;
  return `
    <section class="hero admin-hero" aria-labelledby="page-title">
      <div class="hero-text">
        <p class="eyebrow">SCHOOL YEAR 2026–27</p>
        <h1 id="page-title">School administration</h1>
        <p>Manage staff access, teaching assignments, and grading periods from one workspace.</p>
        ${button('Review grading periods', 'data-view="periods"')}
      </div>
      <div class="admin-hero-icon" aria-hidden="true">${glyph('calendar')}</div>
    </section>
    <section class="stats" aria-label="School operations">
      ${adminStat('Active accounts', demoAccounts.length - locked, locked + ' locked', 'users', 'accounts')}
      ${adminStat('Teaching assignments', demoAssignments.length, 'Grade 6', 'classes', 'assignments')}
      ${adminStat('Open grading periods', open, 'SY 2026–27', 'calendar', 'periods')}
    </section>
    <div class="board">
      <section class="panel"><div class="panel-head"><div><h2>Grading periods</h2><p class="muted">SY 2026–27</p></div></div>
      <div class="queue">${demoTerms.map((term, index) => `<button type="button" class="queue-row" data-admin="term" data-index="${index}">
        ${iconBlock('calendar')}<div><strong>Term ${term.number}</strong><small>${term.open ? 'Score entry enabled' : 'Score entry closed'}</small></div>
        ${periodBadge(term)}${glyph('arrow')}</button>`).join('')}</div></section>
      <section class="panel"><div class="panel-head"><h2>Recent activity</h2>${button('View audit log', 'data-view="audit"', '', 'text')}</div>
      <div class="admin-activity">${auditList(demoAudit.slice(0, 3))}</div></section>
    </div>`;
}

function adminStat(label, value, detail, icon, view) {
  return `<button class="stat" type="button" data-view="${view}">
    ${iconBlock(icon)}<span class="stat-content"><span class="label">${label}</span><strong>${value}</strong><small>${detail}</small></span>${glyph('arrow')}
  </button>`;
}

function accountBadge(account) {
  return account.active ? badge('Active', 'success') : badge('Locked', 'attention');
}

function periodBadge(term) {
  return term.open ? badge('Open', 'success') : badge('Closed');
}

function adminTable(title, columns, rows, filter = '') {
  return `<section class="panel" aria-label="${title}">${filter}
    <div class="table-wrap" role="region" tabindex="0" aria-label="${title}">
      <table><thead><tr>${columns.map(column => '<th scope="col">' + column + '</th>').join('')}</tr></thead>
      <tbody>${rows}</tbody></table>
    </div><p id="admin-empty" class="empty" hidden>No matching records.</p>
  </section>`;
}

function adminAccounts() {
  const rows = demoAccounts.map((account, index) => `<tr data-account-row>
    <td class="person">${account.name}<small>@${account.handle}</small></td><td>${account.role}</td><td>${accountBadge(account)}</td>
    <td><button type="button" class="table-link" data-admin="account" data-index="${index}" aria-label="View account for ${account.name}">View</button></td>
  </tr>`).join('');
  const filter = '<div class="toolbar"><label class="control">Find a staff account<input type="search" id="staff-search" placeholder="Name, username, or role"></label></div>';
  return lead('Staff accounts', 'Review staff access and lock or reactivate an account.', 'Administration') +
    adminTable('Staff accounts', ['Staff member', 'Role', 'Status', 'Action'], rows, filter);
}

function adminAssignments() {
  const rows = groups.map((group, index) => `<tr>
    <td class="person">Grade 6 · ${group.name}<small>${group.subject}</small></td><td>${demoAccounts[demoAssignments[index]].name}</td>
    <td><button type="button" class="table-link" data-admin="assignment" data-index="${index}" aria-label="Manage ${group.name} assignment">Manage</button></td>
  </tr>`).join('');
  return lead('Teaching assignments', 'Review teaching assignments and reassign a class.', 'Administration · SY 2026–27') +
    adminTable('Teaching assignments', ['Class', 'Assigned teacher', 'Action'], rows);
}

function adminPeriods() {
  const rows = demoTerms.map((term, index) => `<tr>
    <td class="person">Term ${term.number}</td><td>${periodBadge(term)}</td>
    <td><button type="button" class="table-link" data-admin="term" data-index="${index}" aria-label="Review Term ${term.number}">Review</button></td>
  </tr>`).join('');
  return lead('Grading periods', 'Review or change when teachers can enter scores.', 'Administration · SY 2026–27') +
    adminTable('Grading periods', ['Period', 'Status', 'Action'], rows);
}

function auditList(entries) {
  return `<ul class="audit-list">${entries.map(entry => `<li>
    ${iconBlock('file')}<div><strong>${entry.action} · ${entry.target}</strong>
    <p class="muted">${entry.time} · Sam Dela Cruz</p>${entry.detail ? '<p class="muted audit-detail">' + escapeText(entry.detail) + '</p>' : ''}</div>
  </li>`).join('')}</ul>`;
}

function escapeText(value) {
  const span = document.createElement('span');
  span.textContent = value;
  return span.innerHTML;
}

function adminAudit() {
  return lead('Audit log', 'Review changes to staff access, teaching assignments, and grading periods.', 'Administration') +
    '<section class="panel admin-activity" aria-label="Administrative changes">' + auditList(demoAudit) + '</section>';
}

function adminForm(action, index, fields, submitLabel) {
  return `<form data-admin-form="${action}" data-index="${index}">
    ${fields}<div class="actions"><button type="submit" class="button ${action === 'assignment' ? 'success' : 'primary'}">${submitLabel}</button>
    ${button('Cancel', 'data-close="drawer"', '')}</div></form>`;
}

function openAdminDetails(action, index) {
  if (action === 'account') {
    const account = demoAccounts[index];
    const verb = account.active ? 'Lock account' : 'Reactivate account';
    const summary = `<p class="muted">@${account.handle} · ${account.role}</p><div class="summary-line"><strong>Access</strong>${accountBadge(account)}</div>`;
    const form = index === 0 ? '' : adminForm(action, index, '<label class="control">Reason for this change<input name="reason" maxlength="120" required></label>', verb);
    openDrawer('Staff account', account.name, summary + form);
  }
  if (action === 'assignment') {
    const group = groups[index];
    const staff = demoAccounts.flatMap((account, staffIndex) => staffIndex > 0 && account.active ? [[staffIndex, account.name]] : []);
    const current = demoAssignments[index];
    const choices = staff.some(([id]) => id === current) ? staff : [[current, demoAccounts[current].name + ' (locked)'], ...staff];
    openDrawer('Teaching assignment', 'Grade 6 · ' + group.name, '<p class="muted">' + group.subject + ' · SY 2026–27</p>' +
      adminForm(action, index, '<label class="control">Assigned teacher<select name="teacher">' + options(choices, current) + '</select></label>', 'Save assignment'));
  }
  if (action === 'term') {
    const term = demoTerms[index];
    const effect = term.open ? 'Closing this term makes its gradebooks read-only.' : 'Opening this term enables score entry for assigned teachers.';
    openDrawer('Grading period', 'Term ' + term.number, '<p class="muted">SY 2026–27</p><div class="summary-line"><strong>Status</strong>' + periodBadge(term) + '</div>' +
      adminForm(action, index, '<p class="muted">' + effect + '</p>', term.open ? 'Confirm close' : 'Confirm open'));
  }
}

function filterAdminAccounts(query) {
  const rows = [...main.querySelectorAll('[data-account-row]')];
  rows.forEach(row => { row.hidden = !includes(row.textContent, query); });
  $('admin-empty').hidden = rows.some(row => !row.hidden);
}

function saveAdminChange(form) {
  const action = form.dataset.adminForm;
  const index = Number(form.dataset.index);
  const values = new FormData(form);
  let entry;
  if (action === 'account' && index > 0) {
    const reason = values.get('reason').trim();
    if (!reason) {
      form.elements.reason.setCustomValidity('Enter a reason for this change.');
      form.elements.reason.reportValidity();
      return;
    }
    const account = demoAccounts[index];
    account.active = !account.active;
    entry = { action: account.active ? 'Account reactivated' : 'Account locked', target: account.name, detail: reason };
  }
  if (action === 'assignment') {
    const teacher = Number(values.get('teacher'));
    if (demoAssignments[index] === teacher) {
      drawer.close();
      return;
    }
    if (teacher === 0 || !demoAccounts[teacher]?.active) return;
    const previous = demoAccounts[demoAssignments[index]].name;
    demoAssignments[index] = teacher;
    entry = { action: 'Assignment updated', target: groups[index].name, detail: previous + ' → ' + demoAccounts[teacher].name };
  }
  if (action === 'term') {
    const term = demoTerms[index];
    term.open = !term.open;
    entry = { action: term.open ? 'Term opened' : 'Term closed', target: 'Term ' + term.number, detail: '' };
  }
  if (!entry) return;
  demoAudit.unshift({ ...entry, time: new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }).format(new Date()) });
  const search = $('staff-search')?.value;
  drawer.close();
  render();
  if (search) {
    $('staff-search').value = search;
    filterAdminAccounts(search);
  }
  (main.querySelector('[data-admin="' + action + '"][data-index="' + index + '"]') || main).focus();
  notify(entry.action);
}
