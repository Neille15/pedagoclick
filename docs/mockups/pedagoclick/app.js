'use strict';

const paths = {
  book: '<path d="M3 5.5A2.5 2.5 0 0 1 5.5 3H11v16H5.5A2.5 2.5 0 0 0 3 21V5.5Zm18 0A2.5 2.5 0 0 0 18.5 3H13v16h5.5A2.5 2.5 0 0 1 21 21V5.5Z"/>',
  chart: '<path d="M4 4v16h16M9 16v-4m4 4V8m4 8v-6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  classes: '<path d="m2 10 10-5 10 5-10 5-10-5Zm4 2v5c3 3 9 3 12 0v-5m4-2v6"/>',
  grade: '<rect x="4" y="5" width="16" height="16" rx="2"/><rect x="8" y="2.5" width="8" height="5" rx="1"/><path d="m8 14 2.5 2.5L16 11"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m2-15a3 3 0 0 1 0 6m4 9v-2a4 4 0 0 0-3.5-4"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4m8-4v4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  file: '<path d="M6 3h8l4 4v14H6zM9 12h6m-6 4h6m-1-13v5h4"/>',
};

const views = {
  overview: { label: 'Overview', icon: 'grid' },
  classes: { label: 'My classes', icon: 'classes' },
  gradebook: { label: 'Gradebook', icon: 'grade' },
  advisory: { label: 'Advisory', icon: 'users' },
};

const groups = [
  { name: 'Bayanihan', subject: 'Mathematics', names: ['Amara Cruz', 'Diego Lim', 'Elena Flores', 'Gabriel Ong', 'Isabel Ramos', 'Joaquin Tan', 'Lara Medina', 'Lucas Bautista', 'Maya Santos', 'Nico Rivera', 'Sofia Aquino', 'Theo Garcia'] },
  { name: 'Masipag', subject: 'Mathematics', names: ['Ada Bello', 'Anton Tolentino', 'Carla Sy', 'Eli Navarro', 'Emma Diaz', 'Enzo Mercado', 'Felix Chua', 'Gina Salazar', 'Hana David', 'Ira Torres', 'Lia Pascual', 'Marco Co'] },
  { name: 'Matatag', subject: 'Science', names: ['Ali Valdez', 'Bea Abad', 'Ciro Francisco', 'Clara Lopez', 'Dani Villanueva', 'Eva Manuel', 'Henry Lao', 'Jia Rosales', 'Leo Reyes', 'Luis Gomez', 'Mila Castillo', 'Ria Guevarra'] },
].map((group, index) => ({
  ...group,
  learners: group.names.map((name, row) => ({ name, id: 'DEMO-' + (101 + index * 12 + row) })),
  assessments: [{ name: ['Fractions quiz', 'Decimals quiz', 'Ecosystems quiz'][index], max: 20, type: 'Written work' }, { name: ['Problem solving task', 'Budget planning task', 'Food web diagram'][index], max: 30, type: 'Performance task' }],
}));

const scores = {};
for (const term of [1, 2]) {
  groups.forEach((group, groupIndex) => group.assessments.forEach((item, itemIndex) => {
    scores[[term, groupIndex, itemIndex]] = group.learners.map((_, row) => {
      const missing = [[4, 1], [3, 0], [2, 0]][groupIndex][itemIndex];
      return term === 2 && row < missing ? null : item.max - ((row * 7 + groupIndex + term) % 9);
    });
  }));
}

const previewParams = new URLSearchParams(window.location.search);
const requestedRole = previewParams.get('role');
const analyticsPage = document.body.dataset.page === 'analytics';
const initialRole = ['teacher', 'adviser', 'admin'].includes(requestedRole) ? requestedRole : 'teacher';
const analyticsViews = {
  'teaching-dashboard': { label: 'My Teaching Dashboard', icon: 'chart' },
  'advisory-dashboard': { label: 'Advisory Dashboard', icon: 'chart' },
  'analysis-dashboard': { label: 'Analysis Dashboard', icon: 'chart' },
};
const state = { role: initialRole, view: initialRole === 'admin' ? 'admin-home' : 'overview', term: 2, group: 0, assessment: 0, filter: 'all', search: '', advisorySearch: '', chart: 0, undo: null };
const $ = id => document.getElementById(id);
const main = $('main');
const drawer = $('drawer');
const finder = $('finder');
const header = $('workspace-header');
const compactNavigation = window.matchMedia('(max-width: 760px)');
let toastTimer;

function glyph(name) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>';
}

function fillIcons() {
  document.querySelectorAll('[data-icon]:empty').forEach(element => { element.innerHTML = glyph(element.dataset.icon); });
}

function scoreList(group = state.group, item = state.assessment) {
  return scores[[state.term, group, item]];
}

function classProgress(index) {
  const entries = groups[index].assessments.flatMap((_, item) => scoreList(index, item));
  const complete = entries.filter(value => value !== null).length;
  return { complete, total: entries.length, percent: Math.round(complete / entries.length * 100) };
}

function badge(text, color = '') {
  return '<span class="pill ' + color + '">' + text + '</span>';
}

function iconBlock(icon, color = '') {
  return '<span class="glyph ' + color + '">' + glyph(icon) + '</span>';
}

function button(text, attrs, icon = 'arrow', kind = '') {
  return '<button type="button" class="button ' + kind + '" ' + attrs + '>' + text + (icon ? glyph(icon) : '') + '</button>';
}

function lead(title, subtitle, label) {
  return '<div class="page-lead"><p class="eyebrow">' + label + '</p><h1 id="page-title">' + title + '</h1><p class="muted">' + subtitle + '</p></div>';
}

function analyticsForRole(role) {
  if (role === 'admin') return ['analysis-dashboard'];
  return role === 'adviser' ? ['teaching-dashboard', 'advisory-dashboard'] : ['teaching-dashboard'];
}

function visibleViews() {
  if (state.role !== 'admin' && !demoAccounts[1].active) return [['overview', views.overview]];
  const workspace = state.role === 'admin' ? adminViews : views;
  return [
    ...Object.entries(workspace).filter(([key]) => key !== 'advisory' || state.role === 'adviser'),
    ...analyticsForRole(state.role).map(key => [key, analyticsViews[key]]),
  ];
}

function workspaceLocation(view, role = state.role) {
  const file = Object.hasOwn(analyticsViews, view) ? 'analytics.html' : 'index.html';
  const params = new URLSearchParams({ role, view });
  return file + '?' + params;
}

function assignedGroups() {
  return groups.flatMap((group, index) => demoAssignments[index] === 1 ? [{ group, index }] : []);
}

function missingWork() {
  return assignedGroups().flatMap(({ group, index: groupIndex }) => group.assessments.map((item, itemIndex) => ({
    group, groupIndex, item, itemIndex, count: scoreList(groupIndex, itemIndex).filter(value => value === null).length,
  }))).filter(item => item.count > 0).sort((a, b) => b.count - a.count);
}

function gradeAction(group, item = 0, missing = false) {
  return 'data-grade="' + group + '" data-item="' + item + '"' + (missing ? ' data-missing="true"' : '');
}

function overview() {
  if (!demoAccounts[1].active) return lead('Account locked', 'The administrator can restore access from Staff accounts.', 'Workspace access');
  const assigned = assignedGroups();
  const open = termIsOpen();
  const work = missingWork();
  const missing = work.reduce((sum, item) => sum + item.count, 0);
  const total = assigned.reduce((sum, { index }) => sum + classProgress(index).total, 0);
  const complete = total ? Math.round((1 - missing / total) * 100) : 0;
  const next = work[0];
  const stats = [
    { name: 'Assigned classes', value: assigned.length, detail: 'Grade 6 classes', icon: 'classes', action: 'data-view="classes"' },
    { name: 'Scores to enter', value: missing, detail: 'Across all classes', icon: 'grade', color: 'attention', action: next ? gradeAction(next.groupIndex, next.itemIndex, true) : 'data-view="gradebook"' },
    state.role === 'adviser'
      ? { name: 'Advisory learners', value: groups[0].learners.length, detail: 'Grade 6 · Bayanihan', icon: 'users', color: 'success', action: 'data-view="advisory"' }
      : { name: 'Assessments', value: assigned.reduce((count, { group }) => count + group.assessments.length, 0), detail: 'In your gradebooks', icon: 'file', color: 'success', action: 'data-view="gradebook"' },
  ];
  return `
    <section class="hero" aria-labelledby="page-title">
      <div class="hero-text"><p class="eyebrow"><span class="open-dot"></span> TERM ${state.term} · ${termIsOpen() ? 'OPEN FOR GRADING' : 'GRADING CLOSED'}</p>
      <h1 id="page-title">Hello, Ms. Reyes.</h1>
      <p>${!total ? 'Your assigned classes will appear here.' : !open ? 'This term is closed. You can review recorded and missing scores.' : next ? 'You have ' + missing + ' scores to enter. Pick up where your classes need you most.' : 'All scores are recorded for this term.'}</p>
      ${button(open && next ? 'Resume grading' : 'Review gradebook', next ? gradeAction(next.groupIndex, next.itemIndex, true) : 'data-view="gradebook"')}</div>
      <div class="hero-art" aria-hidden="true"><div class="orbit"><span class="spark one">✦</span><span class="spark two">✧</span><div class="completion" style="--progress:${complete}%"><div><strong>${complete}%</strong><small>scores entered</small></div></div></div></div>
    </section>
    <section class="stats" aria-label="Term at a glance">
      ${stats.map(item => `<button class="stat" type="button" ${item.action}>${iconBlock(item.icon, item.color)}<span class="stat-content"><span class="label">${item.name}</span><strong>${item.value}</strong><small>${item.detail}</small></span>${glyph('arrow')}</button>`).join('')}
    </section>
    <div class="board">
      <section class="panel" aria-labelledby="queue-title">
        <div class="panel-head"><div><h2 id="queue-title">Needs attention</h2><p class="muted">Assessments with missing scores.</p></div>${badge(work.length + (work.length === 1 ? ' assessment' : ' assessments'))}</div>
        <div class="queue">${work.length ? work.map(task => `<button type="button" class="queue-row" ${gradeAction(task.groupIndex, task.itemIndex, true)}>${iconBlock('clock', 'attention')}<div><strong>${task.item.name}</strong><small>Grade 6 · ${task.group.name}</small></div>${badge(task.count + ' missing', 'attention')}${glyph('arrow')}</button>`).join('') : '<p class="empty">All assessment scores have been entered.</p>'}</div>
      </section>
      <section class="panel" aria-labelledby="progress-title">
        <div class="panel-head"><div><h2 id="progress-title">Grading progress</h2><p class="muted">Scores entered by class this term.</p></div></div>
        <div class="chart">
        ${assigned.map(({ group, index }) => {
          const values = classProgress(index);
          return `<button type="button" class="chart-row" data-chart="${index}" aria-pressed="${index === state.chart}"><span>${group.name}</span><span class="track" aria-hidden="true"><i style="--size:${values.percent}%"></i></span><span>${values.percent}%</span></button>`;
        }).join('')}
        <p class="chart-note" id="chart-note" aria-live="polite"></p>
        </div>
      </section>
    </div>`;
}

function classes() {
  if (!assignedGroups().length) return lead('My classes', 'There are no classes assigned to this teacher.', 'Teaching');
  return lead('My classes', 'Open a gradebook or check how much grading is left in each section.', 'Teaching') + '<section class="section-grid" aria-label="Assigned classes">' + assignedGroups().map(({ group, index }) => {
    const values = classProgress(index);
    return `<article class="panel class-card">${iconBlock('classes', ['','success','attention'][index])}<div><h2>${group.subject}</h2><p class="muted">Grade 6 · ${group.name}</p></div><span class="track" aria-hidden="true"><i style="--size:${values.percent}%"></i></span><p class="muted">${values.complete} of ${values.total} scores entered</p>${button('Open gradebook', gradeAction(index), 'arrow', 'primary')}</article>`;
  }).join('') + '</section>';
}

function options(items, selected) {
  return items.map(([value, label]) => '<option value="' + value + '"' + (value === selected ? ' selected' : '') + '>' + label + '</option>').join('');
}

function gradebook() {
  if (!assignedGroups().length) return lead('Gradebook', 'There are no classes assigned to this teacher.', 'Teaching');
  const group = groups[state.group];
  return lead('Gradebook', 'Find an assessment, filter the roster, and edit a score without leaving the gradebook.', 'Teaching') + `
    <section class="panel" aria-label="Score entry">
      <div class="toolbar">
        <label class="control">Class<select id="group-select">${options(assignedGroups().map(({ group, index }) => [index, group.name + ' · ' + group.subject]), state.group)}</select></label>
        <label class="control">Assessment<select id="assessment-select">${options(group.assessments.map((item, index) => [index, item.name]), state.assessment)}</select></label>
        <label class="control">Status<select id="filter">${options([['all','All scores'],['missing','Missing'],['recorded','Entered']], state.filter)}</select></label>
        <label class="control search-control">Find a learner<input type="search" id="learner-search" placeholder="Name or demo ID"></label>
      </div>
      <div id="table"></div>
    </section>`;
}

function advisory() {
  return lead('Advisory', 'Preview a learner’s assessment scores alongside the roster.', 'Grade 6 · Bayanihan') + `
    <section class="panel" aria-label="Advisory roster"><div class="toolbar"><label class="control">Find a learner<input id="advisory-search" type="search" placeholder="Name or demo ID"></label></div><div id="table"></div></section>`;
}

function includes(key, query) {
  return key.toLowerCase().includes(query.trim().toLowerCase());
}

function matches(person, query) {
  return includes(person.name + ' ' + person.id, query);
}

function renderTable() {
  const isAdvisory = state.view === 'advisory';
  const group = groups[isAdvisory ? 0 : state.group];
  const assessment = group.assessments[state.assessment];
  const entries = scoreList();
  const rows = group.learners.map((person, row) => ({ person, row, value: entries[row] })).filter(entry => {
    if (isAdvisory) return matches(entry.person, state.advisorySearch);
    return matches(entry.person, state.search) && (state.filter === 'all' || (state.filter === 'missing') === (entry.value === null));
  });
  const heading = isAdvisory ? 'Learner roster' : assessment.type + ' · ' + assessment.max + ' points';
  const detail = isAdvisory ? '' : badge(termIsOpen() ? 'Open for grading' : 'Closed · read only', termIsOpen() ? 'success' : '');
  $('table').innerHTML = `
    <div class="table-caption"><span aria-live="polite">${heading} · ${rows.length} of ${group.learners.length} learners</span>${detail}
    ${!isAdvisory && state.undo?.key === [state.term, state.group, state.assessment].join(',') ? button('Undo last score change', 'data-undo', '', 'text') : ''}</div>
    ${rows.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="${isAdvisory ? 'Advisory learners' : 'Assessment scores'}"><table>
    <thead><tr><th scope="col">Learner</th>${isAdvisory ? '<th scope="col">Section</th>' : '<th scope="col">Score</th><th scope="col">Status</th>'}<th scope="col">Action</th></tr></thead>
    <tbody>${rows.map(({ person, row, value }) => `<tr><td class="person">${person.name}<small>${person.id}</small></td>
    ${isAdvisory ? '<td>Grade 6 · Bayanihan</td>' : '<td>' + (value === null ? '—' : value + ' / ' + assessment.max) + '</td><td>' + (value === null ? badge('Missing', 'attention') : badge('Entered', 'success')) + '</td>'}
    <td><button type="button" class="table-link" data-${isAdvisory ? 'learner' : 'score'}="${row}" aria-label="${isAdvisory ? 'Preview report for ' : (termIsOpen() ? 'Edit score for ' : 'View score for ')}${person.name}">${isAdvisory ? 'Preview report' : termIsOpen() ? 'Edit score' : 'View score'}</button></td></tr>`).join('')}</tbody>
    </table></div>` : '<p class="empty">No learners match these filters.</p>'}`;
}

function chartSelection() {
  if (!$('chart-note')) return;
  const assignment = assignedGroups();
  if (!assignment.length) {
    $('chart-note').textContent = 'No assigned classes.';
    return;
  }
  if (!assignment.some(({ index }) => index === state.chart)) state.chart = assignment[0].index;
  document.querySelectorAll('[data-chart]').forEach(element => element.setAttribute('aria-pressed', Number(element.dataset.chart) === state.chart));
  const group = groups[state.chart];
  const values = classProgress(state.chart);
  $('chart-note').textContent = group.name + ' · ' + values.complete + ' of ' + values.total + ' scores entered';
}

const templates = {
  overview, classes, gradebook, advisory,
  'admin-home': adminOverview, accounts: adminAccounts, assignments: adminAssignments, periods: adminPeriods, audit: adminAudit,
};

function render() {
  const available = visibleViews();
  const admin = state.role === 'admin';
  const profile = demoAccounts[admin ? 0 : 1];
  const firstGroup = assignedGroups()[0]?.index;
  if (firstGroup !== undefined && !assignedGroups().some(({ index }) => index === state.group)) {
    Object.assign(state, { group: firstGroup, assessment: 0, filter: 'all', search: '' });
  }
  $('workspace-label').textContent = admin ? 'School administration' : 'Teaching workspace';
  $('profile-avatar').textContent = admin ? 'SD' : 'MR';
  $('profile-name').textContent = profile.name;
  $('profile-role').textContent = { teacher: 'Subject teacher', adviser: 'Adviser', admin: 'Administrator' }[state.role];
  $('term-control').hidden = admin || analyticsPage;
  $('preview-role').value = state.role;
  $('query-label').textContent = analyticsPage ? 'Search workspace views' : admin ? 'Search views or staff accounts' : state.role === 'adviser' ? 'Search views, classes, or learners' : 'Search views or classes';
  $('query').placeholder = $('query-label').textContent;
  $('term').value = state.term;
  $('nav').innerHTML = available.map(([key, view]) => {
    const current = state.view === key ? ' aria-current="page"' : '';
    const content = glyph(view.icon) + view.label;
    if (Object.hasOwn(analyticsViews, key)) {
      return `<a class="nav-button" href="${workspaceLocation(key)}"${current}>${content}</a>`;
    }
    return `<button type="button" class="nav-button" data-view="${key}"${current}>${content}</button>`;
  }).join('');
  const content = analyticsPage ? renderAnalytics(state.view) : templates[state.view]();
  main.innerHTML = '<div class="view">' + content + '</div>';
  if (state.view === 'overview') chartSelection();
  if ($('table')) {
    const input = $(state.view === 'gradebook' ? 'learner-search' : 'advisory-search');
    input.value = state.view === 'gradebook' ? state.search : state.advisorySearch;
    renderTable();
  }
}

function menu(open) {
  header.classList.toggle('menu-open', open);
  $('menu').setAttribute('aria-expanded', open);
}

function revealHeader() {
  if (header.classList.contains('scrolled')) header.classList.add('revealed');
}

function updateHeaderOnScroll() {
  const passedTop = window.scrollY > Math.min(header.offsetHeight, 64);
  header.classList.toggle('scrolled', passedTop);
  header.classList.remove('revealed');
  if (passedTop && header.classList.contains('menu-open') && !header.querySelector('.header-content :focus-visible')) {
    menu(false);
  }
}

function go(view) {
  if (!visibleViews().some(([key]) => key === view)) return;
  const targetIsAnalytics = Object.hasOwn(analyticsViews, view);
  if (targetIsAnalytics !== analyticsPage || (analyticsPage && state.view !== view)) {
    window.location.assign(workspaceLocation(view));
    return;
  }
  state.view = view;
  menu(false);
  render();
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function openGrade(group, item, missing) {
  Object.assign(state, { group, assessment: item, filter: missing ? 'missing' : 'all', search: '' });
  go('gradebook');
}

function openDrawer(label, title, body) {
  $('drawer-label').textContent = label;
  $('drawer-title').textContent = title;
  $('drawer-body').innerHTML = body;
  drawer.showModal();
}

function openScore(row) {
  const group = groups[state.group];
  const item = group.assessments[state.assessment];
  const saved = scoreList()[row];
  openDrawer(termIsOpen() ? 'Score entry' : 'Closed term · read only', group.learners[row].name, `
    <p class="muted">Grade 6 · ${group.name} · Term ${state.term}</p>
    <div class="summary-line"><strong>${item.name}</strong><span>${item.max} points</span></div>
    ${termIsOpen() ? `<form id="score-form" data-row="${row}">
      <label class="control">Score out of ${item.max}<input autofocus id="score-input" type="number" min="0" max="${item.max}" step="0.01" required value="${saved ?? ''}"></label>
      <div class="actions"><button type="submit" class="button success">Save score</button>${button('Cancel','data-close="drawer"','')}</div>
      </form>` : '<div class="summary-line"><strong>Recorded score</strong><span>' + (saved ?? 'Missing') + '</span></div>'}`);
}

function openLearner(row) {
  const group = groups[0];
  openDrawer('Advisory · sample report', group.learners[row].name, `
    <p class="muted">Grade 6 · Bayanihan · Term ${state.term}</p>
    <div class="report-list">${group.assessments.map((item, index) => {
      const score = scoreList(0, index)[row];
      return '<div class="summary-line"><strong>' + item.name + '</strong>' + (score === null ? badge('Missing', 'attention') : '<span>' + score + ' / ' + item.max + '</span>') + '</div>';
    }).join('')}</div>
    <p class="muted">Mathematics assessment preview.</p>`);
}

function notify(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3500);
}

function renderResults() {
  const query = $('query').value;
  const result = [
    ...visibleViews().map(([key, view]) => ({ name: view.label, kind: 'View', action: 'data-view="' + key + '"' })),
    ...(!analyticsPage && state.role !== 'admin' && demoAccounts[1].active ? assignedGroups().map(({ group, index }) => ({ name: group.name + ' · ' + group.subject, kind: 'Class', action: gradeAction(index) })) : []),
    ...(!analyticsPage && state.role === 'admin' ? demoAccounts.map((account, index) => ({ name: account.name, keyword: account.handle, kind: 'Staff account', action: 'data-view="accounts" data-admin="account" data-index="' + index + '"' })) : []),
    ...(!analyticsPage && state.role === 'adviser' && demoAccounts[1].active ? groups[0].learners.map((person, row) => ({ name: person.name, keyword: person.id, kind: 'Advisory learner', action: 'data-learner="' + row + '"' })) : []),
  ].filter(item => includes(item.name + ' ' + (item.keyword || ''), query)).slice(0, 8);
  $('results').innerHTML = result.length ? result.map(item => `<button class="result" type="button" data-result ${item.action}><span>${item.name}</span><small>${item.kind}</small></button>`).join('') : '<p class="empty">No matches found.</p>';
}

function openFinder() {
  $('query').value = '';
  renderResults();
  finder.showModal();
  $('query').focus();
}

document.addEventListener('click', event => {
  const control = event.target.closest('button');
  if (!control) return;
  const data = control.dataset;
  if ('result' in data) finder.close();
  if (data.close) $(data.close).close();
  if (control.id === 'reveal-navigation') {
    revealHeader();
    const firstControl = compactNavigation.matches ? $('menu') : $('nav').querySelector('button');
    firstControl.focus({ preventScroll: true });
  }
  if (control.id === 'menu') menu(control.getAttribute('aria-expanded') === 'false');
  if (control.id === 'open-search') openFinder();
  if (data.view) go(data.view);
  if (data.admin && state.role === 'admin') openAdminDetails(data.admin, Number(data.index));
  if (data.grade !== undefined) openGrade(Number(data.grade), Number(data.item), data.missing === 'true');
  if (data.chart !== undefined) {
    state.chart = Number(data.chart);
    chartSelection();
  }
  if (data.score !== undefined) openScore(Number(data.score));
  if (data.learner !== undefined) {
    if (state.view !== 'advisory') go('advisory');
    openLearner(Number(data.learner));
  }
  if ('undo' in data && termIsOpen() && state.undo) {
    const { key, row, previous } = state.undo;
    scores[key][row] = previous;
    state.undo = null;
    renderTable();
    $('filter').focus();
    notify('Score change undone');
  }
});

document.addEventListener('input', event => {
  if (event.target.id === 'query') renderResults();
  if (event.target.id === 'staff-search') filterAdminAccounts(event.target.value);
  if (event.target.name === 'reason' && event.target.form?.dataset.adminForm) event.target.setCustomValidity('');
  if (event.target.id === 'learner-search' || event.target.id === 'advisory-search') {
    state[event.target.id === 'learner-search' ? 'search' : 'advisorySearch'] = event.target.value;
    renderTable();
  }
});

document.addEventListener('change', event => {
  const { id, value } = event.target;
  if (id === 'preview-role') {
    clearTimeout(toastTimer);
    $('toast').textContent = '';
    if (analyticsPage) {
      window.location.assign(workspaceLocation(analyticsForRole(value)[0], value));
      return;
    }
    state.role = value;
    go(value === 'admin' ? 'admin-home' : 'overview');
    event.target.focus();
  }
  if (id === 'term') {
    state.term = Number(value);
    state.filter = 'all';
    render();
  }
  if (id === 'group-select') {
    Object.assign(state, { group: Number(value), assessment: 0, filter: 'all', search: '' });
    render();
    $('group-select').focus();
  }
  if (id === 'assessment-select') {
    state.assessment = Number(value);
    renderTable();
  }
  if (id === 'filter') {
    state.filter = value;
    renderTable();
  }
});

document.addEventListener('submit', event => {
  if (event.target.dataset.adminForm && state.role === 'admin') {
    event.preventDefault();
    saveAdminChange(event.target);
    return;
  }
  if (event.target.id !== 'score-form') return;
  event.preventDefault();
  if (!termIsOpen()) return;
  const row = Number(event.target.dataset.row);
  const key = [state.term, state.group, state.assessment].join(',');
  const previous = scores[key][row];
  const value = $('score-input').valueAsNumber;
  drawer.close();
  if (value === previous) return;
  state.undo = { key, row, previous };
  scores[key][row] = value;
  renderTable();
  (main.querySelector('[data-score="' + row + '"]') || $('filter')).focus();
  notify('Score saved for ' + groups[state.group].learners[row].name);
});

document.addEventListener('keydown', event => {
  if (event.key === '/' && !event.altKey && !event.ctrlKey && !event.metaKey && !drawer.open && !finder.open && !event.target.closest('input,select,textarea,[contenteditable]')) {
    event.preventDefault();
    openFinder();
  }
  if (event.key === 'Escape' && header.classList.contains('menu-open') && !finder.open && !drawer.open) {
    menu(false);
    $('menu').focus();
  }
});

for (const id of ['hover-edge', 'reveal-navigation']) {
  $(id).addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse') revealHeader();
  });
}
header.addEventListener('pointerleave', event => {
  if (event.pointerType === 'mouse') header.classList.remove('revealed');
});
compactNavigation.addEventListener('change', () => menu(false));
window.addEventListener('scroll', updateHeaderOnScroll, { passive: true });

const requestedView = previewParams.get('view');
const destinations = analyticsPage
  ? analyticsForRole(state.role)
  : visibleViews().map(([key]) => key).filter(key => !Object.hasOwn(analyticsViews, key));
if (destinations.includes(requestedView)) state.view = requestedView;
else if (analyticsPage) state.view = destinations[0];

fillIcons();
render();
updateHeaderOnScroll();
