'use strict';

const academicYears = [
  { id: '2026', label: '2026–2027', periods: ['Term 1', 'Term 2', 'Term 3'], defaultPeriod: 'Term 2' },
  { id: '2025', label: '2025–2026', periods: ['Quarter 1', 'Quarter 2', 'Quarter 3', 'Quarter 4'], defaultPeriod: 'Quarter 4' },
];

const analyticsSections = [
  { id: 'bayanihan', label: 'Bayanihan', grade: '6', learners: 36, advisory: true, subjects: [['Mathematics', 13, true], ['Science', 6], ['English', 8]] },
  { id: 'masipag', label: 'Masipag', grade: '6', learners: 32, subjects: [['Mathematics', 3, true], ['Science', 9], ['English', 6]] },
  { id: 'matatag', label: 'Matatag', grade: '6', learners: 34, subjects: [['Mathematics', 5], ['Science', 19, true], ['English', 11]] },
  { id: 'pagasa', label: 'Pag-asa', grade: '5', learners: 31, subjects: [['Mathematics', 8, true], ['Science', 5], ['English', 0]] },
  { id: 'masigasig', label: 'Masigasig', grade: '5', learners: 33, subjects: [['Mathematics', 11], ['Science', 7], ['English', 4]] },
  { id: 'malikhain', label: 'Malikhain', grade: '4', learners: 30, subjects: [['Mathematics', 6], ['Science', 10], ['English', 4]] },
];

const assessmentComponents = [
  { label: 'Written work', count: 3, factor: .8 },
  { label: 'Performance tasks', count: 2, factor: 1.4 },
  { label: 'Examinations', count: 1, factor: .65 },
];

const formatCount = new Intl.NumberFormat('en-PH');
const formatRate = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 1, style: 'percent' });
const defaultAnalyticsFilters = { year: '2026', period: 'Term 2', grade: '', section: '', subject: '', missingOnly: false };
const analyticsFilters = { ...defaultAnalyticsFilters };
let analyticsDetails = [];

function sectionName(section) {
  return 'Grade ' + section.grade + ' · ' + section.label;
}

function makeAnalyticsRecords(year, period) {
  const number = Number(period.at(-1));
  const currentYear = year === '2026';
  if (currentYear && number === 3) return [];

  return analyticsSections.flatMap((section, index) => section.subjects.map(([subject, missingRate, taught], courseIndex) => {
    const learners = section.learners - (currentYear ? 0 : index % 3 + 1);
    const rate = currentYear ? (number === 1 ? 0 : missingRate) : (number === 4 ? 0 : Math.round(missingRate / number));
    const components = assessmentComponents.map(component => {
      const total = learners * component.count;
      const missing = Math.round(total * rate * component.factor / 100);
      return { label: component.label, total, entered: total - missing };
    });

    const pending = Math.ceil(learners * rate / 85);
    const unavailable = Array.from({ length: pending }, (_, learner) => (learner + courseIndex * 3 + index) % learners);
    return { section, subject, taught, learners, components, unavailable };
  }));
}

function totals(records) {
  return records.reduce((counts, record) => ({
    entered: counts.entered + record.entered,
    total: counts.total + record.total,
  }), { entered: 0, total: 0 });
}

function ratio(value, total) {
  return total ? formatRate.format(value / total) : '—';
}

function formatted(value) {
  return formatCount.format(value);
}

function roleSections(view) {
  if (view === 'advisory-dashboard') return analyticsSections.filter(section => section.advisory);
  if (view === 'analysis-dashboard') return analyticsSections;
  return analyticsSections.filter(section => section.subjects.some(([, , taught]) => taught));
}

function matchesAnalyticsScope(record, view) {
  if (view === 'advisory-dashboard') return record.section.advisory;
  return view === 'analysis-dashboard' || record.taught;
}

function analyticsOptions(view) {
  const sections = roleSections(view);
  const gradeOptions = [...new Set(sections.map(section => section.grade))].sort();
  const sectionOptions = sections.filter(section => !analyticsFilters.grade || section.grade === analyticsFilters.grade);
  const subjectOptions = [...new Set(sectionOptions
    .filter(section => !analyticsFilters.section || section.id === analyticsFilters.section)
    .flatMap(section => section.subjects.filter(([, , taught]) => view === 'advisory-dashboard' || taught).map(([subject]) => subject)))].sort();
  return { gradeOptions, sectionOptions, subjectOptions };
}

function listOptions(values) {
  return values.map(value => [value, value]);
}

function analyticsSelect(key, label, choices, placeholder) {
  const items = placeholder ? [['', placeholder], ...choices] : choices;
  return `<label class="control" for="analytics-${key}">${label}
    <select id="analytics-${key}" data-analytics-filter="${key}">${options(items, analyticsFilters[key])}</select>
  </label>`;
}

function filterPanel(view) {
  const advisory = view === 'advisory-dashboard';
  const teaching = view === 'teaching-dashboard';
  const year = academicYears.find(item => item.id === analyticsFilters.year);
  const { gradeOptions, sectionOptions, subjectOptions } = analyticsOptions(view);
  return `<section class="panel analytics-filters" aria-labelledby="filters-title">
    <div class="analytics-filter-heading">
      <h2 id="filters-title">Academic filters</h2>
      ${button('Reset filters', 'data-analytics-reset', '', 'text')}
    </div>
    <div class="analytics-filter-grid">
      ${analyticsSelect('year', 'School year', academicYears.map(({ id, label }) => [id, label]))}
      ${analyticsSelect('period', 'Grading period', listOptions(year.periods))}
      ${advisory ? '' : analyticsSelect('grade', 'Grade level', gradeOptions.map(grade => [grade, 'Grade ' + grade]), 'All grade levels')}
      ${analyticsSelect('section', advisory ? 'Advisory section' : 'Section', sectionOptions.map(section => [section.id, sectionName(section)]), advisory ? 'All advisory sections' : 'All sections')}
      ${teaching || advisory ? analyticsSelect('subject', 'Subject', listOptions(subjectOptions), 'All subjects') : ''}
    </div>
    ${teaching ? `<label class="analytics-checkbox"><input id="analytics-missingOnly" type="checkbox" data-analytics-filter="missingOnly" ${analyticsFilters.missingOnly ? 'checked' : ''}> Only classes with missing scores</label>` : ''}
  </section>`;
}

function analyticsMetric(label, value, detail, icon, color = '') {
  return `<article class="panel analytics-metric">
    <div>${iconBlock(icon, color)}<h2>${label}</h2></div>
    <strong>${value}</strong><p class="muted">${detail}</p>
  </article>`;
}

function groupTotals(records, keyBy) {
  const labels = new Map();
  for (const record of records) {
    const label = keyBy(record);
    const counts = totals(record.components);
    const previous = labels.get(label) ?? { entered: 0, total: 0 };
    labels.set(label, { entered: previous.entered + counts.entered, total: previous.total + counts.total });
  }
  return [...labels].map(([label, counts]) => ({ label, ...counts }));
}

function readiness(records) {
  const sections = new Map();
  for (const record of records) {
    const entry = sections.get(record.section.id) ?? {
      label: sectionName(record.section), total: record.learners, unavailable: new Set(),
    };
    record.unavailable.forEach(learner => entry.unavailable.add(learner));
    sections.set(record.section.id, entry);
  }
  return [...sections.values()].map(({ label, total, unavailable }) => ({ label, value: total - unavailable.size, total }));
}

function withMeasure(rows, measure) {
  return rows.map(({ label, entered, total }) => ({
    label, total, value: measure === 'missing' ? total - entered : entered,
  }));
}

function analyticsChart({ title, subtitle, rows, unit, description, color = '', empty = 'No records match these filters.' }) {
  return `<section class="panel analytics-chart ${color}" aria-label="${title}">
    <div class="analytics-chart-head"><h2>${title}</h2><p class="muted">${subtitle}</p></div>
    <div class="analytics-chart-rows">${rows.length ? rows.map(row => {
      const index = analyticsDetails.push({ ...row, title, unit, description }) - 1;
      return `<button class="analytics-row" type="button" data-analytics-row="${index}">
        <span class="analytics-row-name">${row.label}</span>
        <span class="analytics-row-count">${formatted(row.value)} / ${formatted(row.total)} <strong>${ratio(row.value, row.total)}</strong></span>
        <span class="track" aria-hidden="true"><i style="--size:${row.value / row.total * 100}%"></i></span>
        <span class="analytics-row-arrow" aria-hidden="true">${glyph('arrow')}</span>
      </button>`;
    }).join('') : '<p class="analytics-chart-empty muted">' + empty + '</p>'}</div>
  </section>`;
}

function analyticsData(view) {
  const records = makeAnalyticsRecords(analyticsFilters.year, analyticsFilters.period)
    .filter(record => matchesAnalyticsScope(record, view))
    .filter(({ section, subject }) =>
      (!analyticsFilters.grade || section.grade === analyticsFilters.grade) &&
      (!analyticsFilters.section || section.id === analyticsFilters.section) &&
      (!analyticsFilters.subject || subject === analyticsFilters.subject))
    .filter(record => !analyticsFilters.missingOnly || record.components.some(item => item.entered < item.total));
  const components = assessmentComponents.map(({ label }) => ({
    label,
    ...totals(records.flatMap(record => record.components.filter(component => component.label === label))),
  })).filter(component => component.total > 0);
  const counts = totals(components);
  return { records, components, counts };
}

function chartDefinitions(view, records, components, readinessRows) {
  const schoolwide = view === 'analysis-dashboard';
  const completion = groupTotals(records, ({ section, subject }) =>
    schoolwide ? sectionName(section) : sectionName(section) + ' · ' + subject);
  const charts = [
    {
      title: 'Score-entry completion',
      subtitle: schoolwide ? 'Entered scores by grade and section.' : 'Entered scores by section and subject.',
      rows: withMeasure(completion, 'entered'), unit: 'scores entered',
      description: 'Entered scores and recorded observations out of eligible assessment opportunities.',
    },
    {
      title: 'Missing scores by assessment component',
      subtitle: 'Where assessment records are still incomplete.',
      rows: withMeasure(components, 'missing'), unit: 'scores missing', color: 'analytics-warning',
      description: 'Assessment opportunities without an entered score or published observation.',
    },
  ];

  if (view === 'advisory-dashboard') {
    charts.push({
      title: 'Pending grades by subject',
      subtitle: 'Reporting results · simulated live',
      rows: records.filter(record => record.unavailable.length).map(record => ({
        label: record.subject, value: record.unavailable.length, total: record.learners,
      })),
      unit: 'grades pending', color: 'analytics-warning',
      empty: records.length ? 'No grades are pending for these filters.' : 'No reporting results match these filters.',
      description: 'Expected learner reporting results that are still pending. This demonstration represents the live reporting view separately from the published score snapshot.',
    });
  }

  if (schoolwide) {
    charts.push({
      title: 'Missing scores by section', subtitle: 'Unentered scores across all subjects.',
      rows: withMeasure(completion, 'missing'), unit: 'scores missing', color: 'analytics-warning',
      description: 'Eligible assessment opportunities that still need a score or published observation in this section.',
    }, {
      title: 'Learner readiness', subtitle: 'Learners with all tracked reporting results available.',
      rows: readinessRows, unit: 'learners ready', color: 'analytics-ready',
      description: 'Learners with all tracked reporting results available out of eligible learners in this sample snapshot.',
    });
  }
  return charts;
}

function aiInterpretationPanel(view, hasData, yearLabel) {
  const advisory = view === 'advisory-dashboard';
  const label = advisory
    ? 'Summarize score entry and pending reporting results.'
    : 'Summarize score entry and see where to review missing scores.';
  return `<section class="panel analytics-interpretation" aria-labelledby="interpretation-heading">
    <header class="interpretation-header">
      <div class="interpretation-intro">
        <span class="interpretation-icon" aria-hidden="true">✦</span>
        <div>
          <div class="interpretation-title"><h2 id="interpretation-heading">AI interpretation</h2>${badge('Simulated')}</div>
          <p class="muted">${hasData ? label : 'No data to interpret for these filters.'}</p>
        </div>
      </div>
      <button type="button" class="button primary" data-analytics-interpret aria-expanded="false"
        aria-controls="interpretation-result" ${hasData ? '' : 'disabled'}>Show interpretation</button>
    </header>
    <div id="interpretation-result" class="interpretation-result" hidden>
      <p class="muted">School year ${yearLabel} · ${analyticsFilters.period} · Current filters</p>
      <div id="interpretation-findings" class="interpretation-findings"></div>
      <p class="muted">Based on the sample dashboard totals. Confirm the results in the charts before acting.</p>
    </div>
  </section>`;
}

function interpretationFindings(view, { records, counts, components }) {
  const largestGap = [...components].sort((a, b) => (b.total - b.entered) - (a.total - a.entered))[0];
  const remaining = counts.total - counts.entered;
  const completion = `${formatted(counts.entered)} of ${formatted(counts.total)} scores are entered (${ratio(counts.entered, counts.total)}).`;
  const gap = remaining
    ? `Most missing scores are in ${largestGap.label}: ${formatted(largestGap.total - largestGap.entered)} of ${formatted(largestGap.total)}.`
    : 'All scores in this view have been entered.';

  if (view === 'advisory-dashboard') {
    const priority = [...records].sort((a, b) => b.unavailable.length - a.unavailable.length)[0];
    const pending = records.reduce((count, record) => count + record.unavailable.length, 0);
    const reporting = pending
      ? `${pending === 1 ? '1 reporting result is pending.' : formatted(pending) + ' reporting results are pending.'} ${priority.subject} has the most: ${formatted(priority.unavailable.length)} of ${formatted(priority.learners)} for ${priority.section.label}.`
      : 'All expected reporting results are available for these filters.';
    return [
      ['Published score snapshot', completion + ' ' + gap],
      ['Simulated reporting results', reporting],
      ['Suggested next step', pending ? `Review ${priority.subject} in Pending grades by subject.` : 'Review the reporting results before preparing learner reports.'],
    ];
  }

  const classes = groupTotals(records, ({ section, subject }) => sectionName(section) + ' · ' + subject);
  const priority = [...classes].sort((a, b) => (b.total - b.entered) - (a.total - a.entered))[0];
  return [
    ['Score-entry progress', completion],
    ['Missing scores', gap],
    ['Suggested next step', remaining
      ? `Review ${priority.label} in Score-entry completion. It has ${formatted(priority.total - priority.entered)} missing scores, the most in this view.`
      : 'Check the selected grading period before moving on to another class.'],
  ];
}

function renderAnalytics(view, { records, components, counts } = analyticsData(view)) {
  analyticsDetails = [];
  const schoolwide = view === 'analysis-dashboard';
  const advisory = view === 'advisory-dashboard';
  const missing = counts.total - counts.entered;
  const pending = records.reduce((count, record) => count + record.unavailable.length, 0);
  const sectionCount = new Set(records.map(record => record.section.id)).size;
  const readinessRows = schoolwide ? readiness(records) : [];
  const ready = readinessRows.reduce((sum, row) => sum + row.value, 0);
  const eligibleLearners = readinessRows.reduce((sum, row) => sum + row.total, 0);
  const thirdMetric = advisory
    ? analyticsMetric('Pending grades', records.length ? formatted(pending) : '—', 'Reporting results · simulated live', 'file', 'attention')
    : schoolwide
      ? analyticsMetric('Learner readiness', ratio(ready, eligibleLearners), eligibleLearners ? `${formatted(ready)} of ${formatted(eligibleLearners)} learners ready` : 'No eligible learners', 'users', 'success')
      : analyticsMetric('Sections represented', formatted(sectionCount), 'With assigned subjects in this view', 'classes');
  const context = advisory ? 'Score entry and reporting readiness for your advisory sections.'
    : schoolwide ? 'Monitor assessment completion and learner readiness across grade levels.'
    : 'Track score-entry progress for your assigned classes.';
  const schoolYear = academicYears.find(year => year.id === analyticsFilters.year);
  const upcoming = schoolYear.id === '2026' && analyticsFilters.period === 'Term 3';

  return `<div class="analytics-page">
    <header class="analytics-heading">
      <div class="analytics-intro"><span class="analytics-heading-icon">${glyph('chart')}</span>
        <div><p class="eyebrow">${advisory ? 'Advisory' : schoolwide ? 'School administration' : 'Teaching workspace'}</p>
        <h1 id="page-title">${analyticsViews[view].label}</h1><p class="muted">${context}</p></div>
      </div>
      <div class="analytics-source">
        ${badge('Published snapshot')}
        <span class="muted">2 Dec 2026 · 10:00 PM Manila time</span>
      </div>
    </header>
    ${filterPanel(view)}
    ${upcoming ? '<p class="panel analytics-empty">This sample grading period has yet to start.</p>' : ''}
    <section class="analytics-metrics" aria-label="Results at a glance">
      ${analyticsMetric('Score-entry completion', ratio(counts.entered, counts.total), counts.total ? `${formatted(counts.entered)} of ${formatted(counts.total)} scores entered` : 'No eligible assessment opportunities', 'grade')}
      ${analyticsMetric('Missing scores', counts.total ? formatted(missing) : '—', counts.total ? ratio(missing, counts.total) + ' of assessment opportunities' : 'No eligible assessment opportunities', 'clock', 'attention')}
      ${thirdMetric}
    </section>
    ${schoolwide ? '' : aiInterpretationPanel(view, counts.total > 0, schoolYear.label)}
    <div class="analytics-chart-grid">
      ${chartDefinitions(view, records, components, readinessRows).map(analyticsChart).join('')}
    </div>
  </div>`;
}

function refreshAnalytics(focusId) {
  const data = analyticsData(state.view);
  main.innerHTML = renderAnalytics(state.view, data);
  $(focusId)?.focus({ preventScroll: true });
  const count = data.records.length;
  $('analytics-status').textContent = count ? 'Results updated. ' + count + (count === 1 ? ' class and subject.' : ' class and subject combinations.') : 'No records match these filters.';
}

mainAnalyticsEvents();

function mainAnalyticsEvents() {
  const target = document.getElementById('main');
  target.addEventListener('change', event => {
    const key = event.target.dataset.analyticsFilter;
    if (!key) return;
    const { value, id, checked } = event.target;
    analyticsFilters[key] = key === 'missingOnly' ? checked : value;

    if (key === 'year') {
      const year = academicYears.find(option => option.id === value);
      Object.assign(analyticsFilters, defaultAnalyticsFilters, { year: value, period: year.defaultPeriod });
    }
    if (key === 'grade') Object.assign(analyticsFilters, { section: '', subject: '' });
    if (key === 'section') analyticsFilters.subject = '';
    refreshAnalytics(id);
  });

  target.addEventListener('click', event => {
    const reset = event.target.closest('[data-analytics-reset]');
    if (reset) {
      Object.assign(analyticsFilters, defaultAnalyticsFilters);
      refreshAnalytics('analytics-year');
      return;
    }

    const interpretation = event.target.closest('[data-analytics-interpret]');
    if (interpretation) {
      const result = $('interpretation-result');
      const show = result.hidden;
      if (show) {
        const findings = interpretationFindings(state.view, analyticsData(state.view));
        $('interpretation-findings').innerHTML = findings.map(([label, text]) =>
          `<section><h3>${label}</h3><p>${text}</p></section>`).join('');
      }
      result.hidden = !show;
      interpretation.setAttribute('aria-expanded', show);
      interpretation.textContent = show ? 'Hide interpretation' : 'Show interpretation';
      $('analytics-status').textContent = show ? 'Sample interpretation is ready below the button.' : '';
      return;
    }

    const trigger = event.target.closest('[data-analytics-row]');
    if (!trigger) return;
    const detail = analyticsDetails[Number(trigger.dataset.analyticsRow)];
    openDrawer(detail.title, detail.label, `
      <p class="muted">${detail.description}</p>
      <div class="summary-line"><strong>Count</strong><span>${formatted(detail.value)} ${detail.unit}</span></div>
      <div class="summary-line"><strong>Eligible records</strong><span>${formatted(detail.total)}</span></div>
      <div class="summary-line"><strong>Share</strong><span>${ratio(detail.value, detail.total)}</span></div>`);
  });
}
