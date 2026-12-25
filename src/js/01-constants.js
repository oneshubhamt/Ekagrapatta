/* =========================================================================
 * 1. CONSTANTS & DEFAULTS (Clean Schema v5 — Grouped State, Typed Lanes, Pure IDB & Sparse Streams)
 * ========================================================================= */
const APP_VERSION = 'a109';
const SCHEMA_VERSION = 5;
const IDB_NAME = 'ekagrapatta_db';
const IDB_VERSION = 5;
const STORE_META = 'meta';
const STORE_GOALS = 'goals';
const STORE_DAYS = 'days';
const STORE_CALENDAR = 'calendar';
const STORE_NOTES = 'notes';
const META_CLOCK_KEY = 'clock';
const META_CONFIG_KEY = 'config';
const META_WORKSPACE_KEY = 'workspace';
const META_LOCAL_KEY = 'local';
const SCRATCH_KEY = 'scratch';
const LIVE_KEY = `ekagrapatta.v${SCHEMA_VERSION}.live`;
const DEVICE_PREFS_KEY = `ekagrapatta.v${SCHEMA_VERSION}.device`;
const STORAGE_LOCK_NAME = `ekagrapatta.v${SCHEMA_VERSION}.storage`;
const SYNC_CHANNEL_NAME = `ekagrapatta.v${SCHEMA_VERSION}.sync`;
const STALE_THRESHOLD_DAYS = 5;
const NOTE_DEBOUNCE_MS = 400;
const NOTE_MAX_CHARS = 100000;
const MAX_NOTES = 5000;
const NOTE_CACHE_MAX = 32;
const DAYS_BOOT_WINDOW_DAYS = 90;
const ENERGY_TIDE_WINDOW_DAYS = 90;
const OLDER_DAYS_CHUNK_SIZE = 60;
const LIVE_MAX_STALE_MS = 12 * 3600 * 1000;
const SW_UPDATE_CHECK_MS = 60 * 60 * 1000;
const SW_ONLINE_COOLDOWN_MS = 60 * 1000;
const SW_TRUSTED_POLICY_NAME = 'ekagrapatta-sw';
const MAX_GOALS = 40;
const MAX_ACTIVE_TRACKS = 2;
const MAX_DOMAINS_PER_GOAL = 30;
const MAX_PHASES_PER_GOAL = 8;
const MAX_CYCLES_PER_TRACK = 24;
const MAX_RHYTHM_SEASONS = 48;
const MAX_BLOCKS_PER_DAY = 120;
const MAX_CALENDAR_EVENTS = 2000;
const MAX_FRICTION_RULES = 12;
const MAX_REST_ACTIVITIES = 12;
const DAY_MODES = ['standard', 'sprint', 'light', 'rest'];
const DAY_MODE_CYCLE = ['standard', 'light', 'rest', 'sprint'];
const FLOOR_UNITS = ['blocks', 'minutes'];
const MODE_CALC_TYPES = ['explicit', 'relative'];
const DAY_MODE_META = {
  standard: { key: 'standard', short: 'Std',  label: 'Standard',       glyph: '●'  },
  light:    { key: 'light',    short: 'Lgt',  label: 'Light / Travel', glyph: '◐'  },
  sprint:   { key: 'sprint',   short: 'Spr',  label: 'Sprint',         glyph: '●▸' },
  rest:     { key: 'rest',     short: 'Rest', label: 'Rest Day',       glyph: '○'  }
};
const DEFAULT_RHYTHM_WEEK = { '1': 'standard', '2': 'standard', '3': 'standard', '4': 'standard', '5': 'standard', '6': 'standard', '0': 'standard' };
const DEFAULT_FLOOR_MODES = {
  blocks:  { rest: 0, light: 2,  standard: 4,   sprint: 6   },
  minutes: { rest: 0, light: 60, standard: 120, sprint: 180 }
};
const DEFAULT_FLOOR_OFFSETS = {
  blocks:  { light: -2,  sprint: 2  },
  minutes: { light: -60, sprint: 60 }
};
const GOAL_STATUSES = ['planned', 'active', 'paused', 'completed', 'retired'];
const GOAL_ACCENT_TOKENS = ['sage', 'slate', 'amber', 'plum', 'clay'];
const BLOCK_STATES = ['bead', 'anchored', 'inscribed'];
const BLOCK_BUCKETS = ['morning', 'afternoon', 'evening', 'anytime'];
const BLOCK_BUCKET_META = {
  morning:   { key: 'morning',   label: 'Morning',   defaultStartMin: 540 },
  afternoon: { key: 'afternoon', label: 'Afternoon', defaultStartMin: 840 },
  evening:   { key: 'evening',   label: 'Evening',   defaultStartMin: 1140 },
  anytime:   { key: 'anytime',   label: 'Anytime',   defaultStartMin: null }
};
const BLOCK_SOURCES = ['timer', 'manual', 'recovery', 'partial'];
const CALENDAR_EVENT_KINDS = ['anchor', 'milestone', 'external', 'blockout'];
const CALENDAR_TIME_MODES = ['interval', 'point', 'allDay'];
const MAX_DAY_CUTOFF_MIN = 360;
const MAX_DAY_END_MIN = 1800;
const DEFAULT_DAY_WINDOW = { dayStartMin: 360, dayEndMin: 1380 };
const DAY_RHYTHM_PRESETS = [
  { id: 'early',    label: 'Early',     dayStartMin: 300, dayEndMin: 1260, dayCutoffMin: 0 },
  { id: 'standard', label: 'Standard',  dayStartMin: 360, dayEndMin: 1380, dayCutoffMin: 0 },
  { id: 'night',    label: 'Night Owl', dayStartMin: 600, dayEndMin: 1560, dayCutoffMin: 240 },
  { id: 'full',     label: 'Full 24h',  dayStartMin: 0,   dayEndMin: 1440, dayCutoffMin: 0 }
];
const DESIGN_CRAFT_CLASSES = {
  atmosphere: 'fx-atmosphere',
  veil: 'fx-veil'
};
const DESIGN_CRAFT_KEYS = Object.keys(DESIGN_CRAFT_CLASSES);
const TEXT_SCALES = [90, 95, 100, 110, 120];
const TIMER_PROBE_MS = 120;
const TIMER_MIN_RATIO = 0.10;
const TIMER_FULL_RATIO = 0.80;
const TIMER_MIN_LOG_SEC = 60;
const TIMER_DONE_ARM_MS = 4000;
const OVERTIME_RECOVER_MIN_SEC = 3600;
const MANUAL_DUR_PRESETS = [15, 25, 45, 60, 90];
const WEEKDAYS = [
  { key: '1', short: 'Mo', name: 'Mon' },
  { key: '2', short: 'Tu', name: 'Tue' },
  { key: '3', short: 'We', name: 'Wed' },
  { key: '4', short: 'Th', name: 'Thu' },
  { key: '5', short: 'Fr', name: 'Fri' },
  { key: '6', short: 'Sa', name: 'Sat' },
  { key: '0', short: 'Su', name: 'Sun' }
];

const PRESETS = [
  { id: 'ignition', label: '10/5 Ignition', focus: 10, rest: 5 },
  { id: 'rebuild',  label: '15/5 Warm-Up',  directLabel: '15/5 Rebuild', focus: 15, rest: 5 },
  { id: 'classic',  label: '25/5 Classic',  focus: 25, rest: 5 },
  { id: 'stretch',  label: '35/5 Stretch',  focus: 35, rest: 5 },
  { id: 'deep',     label: '50/10 Deep',    focus: 50, rest: 10 }
];

const REST_ACTIVITIES = [
  { id: 'pace',     title: 'Leave Chair & Pace',        desc: 'Step away from the desk. Walk laps around the room, hallway, or balcony until the chime.' },
  { id: 'shakeout', title: 'Short Physical Shake-Out',  desc: 'Do 10–15 push-ups, shoulder rolls, or a standing back stretch to refresh circulation.', directDesc: 'Do 10–15 push-ups, shoulder rolls, or a standing back stretch to reset blood flow.' },
  { id: 'eyes',     title: 'Far-Distance Eye Rest',     desc: 'Stand by a window and look at distant trees, buildings, or the sky to unfocus your eyes.' },
  { id: 'water',    title: 'Water & Cool Face Splash',  directTitle: 'Water & Cold Face Splash', desc: 'Drink a full glass of water and splash cool water on your face to feel refreshed.', directDesc: 'Drink a full glass of water and splash cold water on your face to clear sluggishness.' },
  { id: 'chore',    title: 'Mindless Micro-Chore',      desc: 'Refill your water bottle, straighten your desk, or put away 3 stray items. No planning.' }
];

const CALM_FRICTION_RULES = [
  { id: 'bed_out',     text: 'Workspace clear and ready for one task' },
  { id: 'no_screens',  text: 'Single-task screen (only active work tabs open)' },
  { id: 'phone_away',  text: 'Phone out of sight or on Do Not Disturb' },
  { id: 'apps_block',  text: 'Distracting feeds closed or feed blocker active' },
  { id: 'light_shoes', text: 'Good workspace lighting and water within reach' },
  { id: 'stand_ready', text: 'Clear space ready for standing or reading blocks' },
  { id: 'first_hour',  text: 'Calm, screen-free first hour of the morning' }
];

const DIRECT_FRICTION_RULES = [
  { id: 'bed_out',     text: 'Bed out of play (pillows stowed / blanket folded / bag on mattress)' },
  { id: 'no_screens',  text: 'Zero screens on the mattress' },
  { id: 'phone_away',  text: 'Phone physically in another room / zipped bag' },
  { id: 'apps_block',  text: 'YouTube & Instagram uninstalled / browser feed blocker active' },
  { id: 'light_shoes', text: 'Bright overhead light on & indoor footwear worn at desk' },
  { id: 'stand_ready', text: 'Standing stack / clear floor space ready for reading blocks' },
  { id: 'first_hour',  text: 'Protected first hour of morning (no YT/IG)' }
];

function formatQualSub(mods, sleepWord) {
  const dims = [];
  if (mods?.posture !== false) dims.push('posture');
  if (mods?.sleep !== false) dims.push(sleepWord);
  dims.push('domains', 'hours');
  const joined = dims.length === 2
    ? `${dims[0]} and ${dims[1]}`
    : `${dims.slice(0, -1).join(', ')}, and ${dims[dims.length - 1]}`;
  return `Optional 1–5 session ratings across ${joined}.`;
}

const VOICE_COPY = {
  calm: {
    voiceNote: 'Calm, cultivating phrasing — great for everyday focus and steady habit-building.',
    railTitle: 'Workspace & Rhythm',
    railNapFreeChip: 'Upright',
    railNapTakenChip: 'Nap logged',
    railCuesChip: (done, total, allLocked) => allLocked ? `${total}/${total} ready ✓` : `${done}/${total} cues`,
    railQuickChip: 'Quick restart ready',
    railRecoveryFull: 'Re-center',
    railRecoveryTitle: 'Gentle Re-center (10m/15m low-friction restart block)',
    postureTitle: 'Workspace Posture',
    postureHint: 'Auto-sets by Domain',
    postureGroupAria: 'Workspace Posture',
    postureSeatedLbl: 'Seated · Desk',
    postureStandingLbl: 'Standing · Active',
    postureSeatedLive: 'Seated · Desk',
    postureStandingLive: 'Standing · Active',
    postureSeatTitle: 'Seated at desk: Deep work, writing, problem solving',
    postureStandTitle: 'Standing or pacing: Reading, reviews, and notes',
    floorTitle: 'Daily Focus Floor',
    floorIdle: 'Build steady momentum one block at a time.',
    floorMet: 'Daily floor met — steady rhythm built. Any extra blocks are a bonus.',
    cuesTitle: 'Workspace & Environment Cues',
    cuesSub: 'Thoughtful setup makes focus effortless.',
    cuesAllLocked: (n) => `All ${n} workspace cues ready ✓`,
    sleepTitle: 'Daytime Energy & Sleep Rhythm',
    napFreeTitle: 'Unbroken Daytime Rhythm',
    napFreeSub: "Steady energy — supporting tonight's sleep",
    napTakenSub: 'Rest noted — ease back in at your own pace',
    napBtnTake: 'Log Daytime Nap',
    napBtnClear: 'Mark Nap-Free',
    drowsyBtn: 'Feeling Low-Energy / Drowsy',
    drowsyShow: 'Energy Boost',
    drowsyHead: 'Quick 5-minute energy lift:',
    drowsySteps: [
      'Drink a full glass of water and splash cool water on your face.',
      'Take a 5-minute walk or a light stretch to wake up your body.'
    ],
    drowsyStep3Parts: ['Try a gentle ', 'Standing', " 15-minute block to keep tonight's sleep rhythm strong."],
    winsTitle: "Today's Fresh Starts",
    winsSub: 'Moments you paused, re-centered, and chose to continue.',
    headlinePlaceholder: 'What supported your focus today? (optional 1-line headline)',
    ledgerTitle: '7-Day Rhythm Ledger',
    ledgerFlagR: 'Fresh Start',
    ledgerFlagTitle: (n) => `${n} fresh start(s)`,
    scratchPlaceholder: 'Park stray thoughts, ideas, formulas, or to-dos here — stay lightly in your flow.',
    domainNotePlaceholder: (name) => `Notes, key takeaways, or breadcrumbs for ${name}…`,
    diaryPlaceholder: (dateLbl) => `Journal thoughts, reflections, or what shifted on ${dateLbl}…`,
    recBadge: 'Every Moment Is a Fresh Start',
    recTitle: 'Re-center & Begin Gently',
    recDesc: 'A detour never erases your day. Release the pressure of perfection and ease back in with one calm, low-friction block:',
    recBoxKicker: 'Gentle Physical Shift',
    recChecks: [
      'Step away from feeds and place your phone out of reach',
      'Stand up, drink water, and refresh your face',
      'Choose one small opening step below (keeps your usual timer intact)'
    ],
    recIntentLabel: 'Small opening step (optional)',
    recIntentPlaceholder: 'e.g., Read 1 paragraph or try 2 practice problems',
    recLaunch10: 'Start 10-Min Restart',
    recLaunch15: '15-Min Restart',
    timerInit: 'Ready when you are. Clear your space and begin at your own pace.',
    timerActiveSub: 'Steady focus.',
    timerPaused: 'Paused. Take a quiet breath and resume when ready.',
    timerOvertimeFocus: 'Target reached — finish your thought and tap Done when ready.',
    timerOvertimeRest: 'Rest target reached. Tap Done when you are ready to return.',
    timerRecRunning: (m) => `Re-centered · ${m}m gentle restart block running.`,
    timerRecLaunch: (m, norm) => `Re-centered · ${m}m restart block running (usual ${norm}m preserved).`,
    timerRecToast: (m) => `Fresh start running · ${m}m restart block.`,
    phaseRec: (name) => `Restart Block · ${name}`,
    restCue: (minWord) => `Quiet pauses let your mind settle and recharge. Enjoy ${minWord} away from feeds and screens.`,
    recPill: 'Restart',
    insBaselinePartial: 'In Progress',
    insBaselineBelow: 'In progress',
    insQualSub: (mods) => formatQualSub(mods, 'sleep rhythm'),
    insGoalSub: 'See how your focus time aligns with your primary goal.',
    insDomSub: 'Notice which domains are thriving and which could use attention.',
    insRhyHourSub: 'Steady focus hours alongside gentle restart blocks.',
    insRhyRecLegend: 'Restart Block',
    insRhyAria: 'Time of day distribution of focus blocks and gentle restart blocks',
    insRhyBarTip: (span, n) => `${span}: ${n} restart block(s)`,
    insRhyReadoutRec: 'restart',
    insRhyPeakRecOnly: 'Restarts only',
    insRhyCalloutRec: (span, n) => `Most gentle restarts happened around ${span} (${n}).`,
    insBaselineLighter: (avg, p25, p75) => `Lighter week (${avg}/active day vs. usual ${p25}–${p75}). Ease in with one small block when ready.`,
    insRadarTitle: 'Domain Attention Radar',
    insRadarSub: (name, days) => `${name} domains ready for a fresh visit (${days}+ days).`,
    insRadarWaiting: (n) => `${n} waiting`,
    insRadarAllOk: 'All active',
    insCorrTitle: 'Habits & Focus Patterns',
    insCorrSub: 'Insights from your own logs — see which daily cues support your focus.',
    insCorrNapCard: 'Sleep Rhythm vs. Focus',
    insCorrNapEmpty: 'Log a few days to see how your daytime energy and sleep rhythm support focus.',
    insCorrNapTaken: 'Nap Logged',
    insCorrNapHigher: (d) => `Nap days averaged ${d} more blocks/day — your body may be appreciating extra rest.`,
    insCorrCuesCard: (min, total) => `Workspace Cues (≥${min}/${total})`,
    insCorrCuesHigh: (min) => `Ready (≥${min})`,
    insCorrCuesLow: (min) => `Fewer (<${min})`,
    insCorrCuesEmpty: (min, total) => `Check off at least ${min}/${total} workspace cues to see how environment setup supports your focus.`,
    insCorrCuesPos: (min, total, d) => `Days with ≥${min}/${total} workspace cues average +${d} more blocks/day.`,
    insCorrCuesNeg: (d) => `Lower-cue days averaged ${d} more blocks — keep noticing what helps most.`,
    insCorrCuesEven: 'Steady focus across both workspace cue levels so far.',
    insCorrCuesAll: (days, min, total) => `Consistent workspace setup: all ${days} active ${days === 1 ? 'day' : 'days'} had ≥${min}/${total} cues ready.`,
    insCorrPosCard: 'Posture Mix',
    insCorrPosEmpty: 'No posture data yet — alternate Seated desk work with Standing active blocks.',
    insCorrPosSeated: 'All blocks seated so far. Try Standing for reading or notes for a refreshing change of pace.',
    insKpiRecShort: 'restart',
    insKpiWinEmpty: (n) => `${n} fresh ${n === 1 ? 'start' : 'starts'}`,
    insKpiWinSuffix: (n) => ` · ${n} fresh`,
    insDriftZero: (name, tot) => `Alignment check: 0% of logged time went to your active focus (${name}) — all ${tot} went to parked items.`,
    insDriftPart: (name, pct) => `Alignment check: ${name} holds ${pct}% of logged time in this window.`,
    insHeatRec: (n) => ` · ${n} fresh ${n === 1 ? 'start' : 'starts'}`,
    synthCuesActive: (d) => `Workspace cues active across ${d} ${d === 1 ? 'day' : 'days'} — complete your first focus block to unlock pace & allocation insights.`,
    synthRadarTop: (name, d) => `${name} ready for a visit (${d}d)`
  },
  direct: {
    voiceNote: 'Direct, no-nonsense behavioral reset phrasing — Bed-Rule guardrails, Slip Recovery, and Self-Trust Ledger.',
    railTitle: 'Guardrails & Rhythm',
    railNapFreeChip: 'Nap-free',
    railNapTakenChip: 'Nap taken',
    railCuesChip: (done, total, allLocked) => allLocked ? `${total}/${total} locked ✓` : `${done}/${total} locked`,
    railQuickChip: 'Recovery sprint ready',
    railRecoveryFull: 'Urge / Slip',
    railRecoveryTitle: 'Open Slip & Urge Recovery (10m/15m non-destructive sprint)',
    postureTitle: 'Posture Lock',
    postureHint: 'Auto-sets by Domain',
    postureGroupAria: 'Posture Lock (Off the Bed)',
    postureSeatedLbl: 'Seated · Pen & Paper',
    postureStandingLbl: 'Standing · Reading',
    postureSeatedLive: 'Seated · Desk',
    postureStandingLive: 'Standing · Reading',
    postureSeatTitle: 'Seated at desk: Deep problem solving, writing, timed drills',
    postureStandTitle: 'Standing or pacing: Passages, notes — stays off bed',
    floorTitle: 'Daily Low-Floor Tracker',
    floorIdle: 'Hit your floor first to rebuild self-trust.',
    floorMet: 'Daily floor met — self-trust rebuilt. Extra blocks are a bonus.',
    cuesTitle: 'Environment & Bed-Rule Guardrails',
    cuesSub: 'Mechanical friction beats willpower.',
    cuesAllLocked: (n) => `All ${n} guardrails locked ✓`,
    sleepTitle: 'Sleep Pressure & Anti-Nap Guard',
    napFreeTitle: 'Zero Daytime Naps Today',
    napFreeSub: 'Clean & upright — night sleep protected',
    napTakenSub: 'Stay upright for the rest of the day',
    napBtnTake: 'Mark Nap Taken',
    napBtnClear: 'Reset to Nap-Free',
    drowsyBtn: 'Feeling Groggy / Want to Lie Down',
    drowsyShow: 'Show Rescue',
    drowsyHead: 'Don\'t lie down "just for 10 mins."',
    drowsySteps: [
      'Splash cold water on your face and drink a full glass of water right now.',
      'Pace the room for 5 minutes or do 10–15 push-ups to raise alertness.'
    ],
    drowsyStep3Parts: ['Run a ', 'Standing', " 15-minute block and protect tonight's 7–8 hr sleep pressure."],
    winsTitle: "Today's Recovery Wins",
    winsSub: 'Scroll urges broken instead of writing off the day.',
    headlinePlaceholder: 'One-line headline for today (what helped or broke focus)',
    ledgerTitle: '7-Day Self-Trust Ledger',
    ledgerFlagR: 'Recovery Win',
    ledgerFlagTitle: (n) => `${n} recovery win(s)`,
    scratchPlaceholder: 'Park stray thoughts, urges, formulas, or to-dos here — stay in your block.',
    domainNotePlaceholder: (name) => `Notes, mistake log, or breadcrumbs for ${name}…`,
    diaryPlaceholder: (dateLbl) => `Daily log & honest post-mortem for ${dateLbl}…`,
    recBadge: 'Kill the "Day Is Ruined" Reflex',
    recTitle: 'Reset Right Now',
    recDesc: 'A slip does not erase the day. All-or-nothing thinking turns a 20-minute scroll into a 3-day binge. Break the loop mechanically right now:',
    recBoxKicker: 'Physical Reset',
    recChecks: [
      'Close YouTube/Instagram/X and put phone in another room or zipped bag',
      'Stand up, drink water, and splash cold water on your face',
      'Commit to one tiny restart intent below (preserves your normal timer)'
    ],
    recIntentLabel: 'Tiny restart intent (optional)',
    recIntentPlaceholder: 'e.g., Read 1 paragraph or solve 2 practice questions',
    recLaunch10: 'Launch 10-Min Recovery',
    recLaunch15: '15-Min Recovery',
    timerInit: 'Ready when you are. Phone in another room before pressing Start.',
    timerActiveSub: 'Upright posture.',
    timerPaused: 'Paused. Stay off your phone and resume when ready.',
    timerOvertimeFocus: 'Target hit — wrap the step cleanly and tap Done.',
    timerOvertimeRest: 'Rest time up. Tap Done and get back to your desk.',
    timerRecRunning: (m) => `Loop broken · ${m}m recovery sprint running.`,
    timerRecLaunch: (m, norm) => `Loop broken · ${m}m recovery sprint running (normal ${norm}m preserved).`,
    timerRecToast: (m) => `Recovery sprint running · ${m}m — finish to log the win.`,
    phaseRec: (name) => `Recovery Sprint · ${name}`,
    restCue: (minWord) => `Boredom resets your dopamine baseline. Tolerate ${minWord} — no YouTube, Instagram, phone, or bed.`,
    recPill: 'Recovery',
    insBaselinePartial: 'Below Floor',
    insBaselineBelow: 'Below floor',
    insQualSub: (mods) => formatQualSub(mods, 'rest discipline'),
    insGoalSub: 'Verify whether your hours match your primary focus.',
    insDomSub: 'Spot neglected areas before blind spots grow.',
    insRhyHourSub: 'Steady focus hours vs. slip-recovery sprint hours.',
    insRhyRecLegend: 'Recovery Sprint',
    insRhyAria: 'Time of day distribution of focus blocks and recovery sprints',
    insRhyBarTip: (span, n) => `${span}: ${n} recovery sprint(s)`,
    insRhyReadoutRec: 'recovery',
    insRhyPeakRecOnly: 'Recovery only',
    insRhyCalloutRec: (span, n) => `Most urges/recoveries hit around ${span} (${n}).`,
    insBaselineLighter: (avg, p25, p75) => `Lighter week (${avg}/active day vs. usual ${p25}–${p75}). Protect your daily floor first.`,
    insRadarTitle: 'Domain Staleness Radar',
    insRadarSub: (name, days) => `${name} domains untouched for ${days}+ days.`,
    insRadarWaiting: (n) => `${n} stale`,
    insRadarAllOk: 'All fresh',
    insCorrTitle: 'Habit-to-Output Correlations',
    insCorrSub: 'Empirical proof from your own logs — guardrails vs. daily focus output.',
    insCorrNapCard: 'Anti-Nap Guard vs. Output',
    insCorrNapEmpty: 'Log a few days to measure how staying upright affects your output.',
    insCorrNapTaken: 'Nap Taken',
    insCorrNapHigher: (d) => `Nap days averaged ${d} more blocks/day — check night sleep duration.`,
    insCorrCuesCard: (min, total) => `Bed-Rule Friction (≥${min}/${total})`,
    insCorrCuesHigh: (min) => `High (≥${min})`,
    insCorrCuesLow: (min) => `Lower (<${min})`,
    insCorrCuesEmpty: (min, total) => `Check off at least ${min}/${total} Bed-Rule items to compare high- vs. low-friction days.`,
    insCorrCuesPos: (min, total, d) => `High Bed-Rule compliance (≥${min}/${total}) yields +${d} blocks/day.`,
    insCorrCuesNeg: (d) => `Lower-checklist days averaged ${d} more blocks — keep logging checks daily.`,
    insCorrCuesEven: 'Steady output across both checklist tiers so far.',
    insCorrCuesAll: (days, min, total) => `Strong environment discipline: all ${days} active ${days === 1 ? 'day' : 'days'} met ≥${min}/${total} rules.`,
    insCorrPosCard: 'Posture Lock Split',
    insCorrPosEmpty: 'No posture data yet — alternate Seated pen-and-paper with Standing reading.',
    insCorrPosSeated: 'All blocks seated so far. Try Standing for reading/notes to prevent afternoon grogginess.',
    insKpiRecShort: 'rec',
    insKpiWinEmpty: (n) => `${n} recovery ${n === 1 ? 'win' : 'wins'}`,
    insKpiWinSuffix: (n) => ` · ${n} win${n === 1 ? '' : 's'}`,
    insDriftZero: (name, tot) => `Strategy drift check: 0% of logged time went to your active target (${name}) — all ${tot} went to parked items.`,
    insDriftPart: (name, pct) => `Strategy drift check: ${name} holds ${pct}% of logged time in this window.`,
    insHeatRec: (n) => ` · ${n} recovery`,
    synthCuesActive: (d) => `Guardrails active across ${d} ${d === 1 ? 'day' : 'days'} — complete your first focus block to unlock pace & allocation insights.`,
    synthRadarTop: (name, d) => `${name} untouched for ${d}d`
  }
};

function getVoiceCopy(voice) {
  return voice === 'direct' ? VOICE_COPY.direct : VOICE_COPY.calm;
}

const STARTER_GOALS = [
  {
    id: 'goal_primary', kind: 'goal', name: 'Primary Goal', accentToken: 'sage', sortOrder: 0,
    startDate: '', targetDate: '', tentative: 'Main Focus', status: 'active',
    pauseState: null, closedAt: null, phases: [], cycles: [], pattaSnapshot: null,
    domains: [
      { id: 'dom_pri_core',   name: 'Core Focus',          defaultPosture: 'seated',   archived: false },
      { id: 'dom_pri_prac',   name: 'Deep Practice',       defaultPosture: 'seated',   archived: false },
      { id: 'dom_pri_read',   name: 'Reading & Notes',     defaultPosture: 'standing', archived: false },
      { id: 'dom_pri_review', name: 'Review & Synthesis',  defaultPosture: 'seated',   archived: false }
    ]
  },
  {
    id: 'track_reading', kind: 'track', name: 'Daily Reading', accentToken: 'slate', sortOrder: 1,
    startDate: '', targetDate: '', tentative: 'Ongoing Track', status: 'planned',
    pauseState: null, closedAt: null, phases: [], cycles: [], pattaSnapshot: null,
    domains: [
      { id: 'dom_read_books', name: 'Books & Longform',    defaultPosture: 'standing', archived: false },
      { id: 'dom_read_notes', name: 'Notes & Highlights',  defaultPosture: 'seated',   archived: false }
    ]
  },
  {
    id: 'goal_project', kind: 'goal', name: 'Side Project', accentToken: 'amber', sortOrder: 2,
    startDate: '', targetDate: '', tentative: 'Planned', status: 'planned',
    pauseState: null, closedAt: null, phases: [], cycles: [], pattaSnapshot: null,
    domains: [
      { id: 'dom_proj_build', name: 'Build',               defaultPosture: 'seated',   archived: false },
      { id: 'dom_proj_res',   name: 'Research',            defaultPosture: 'standing', archived: false }
    ]
  }
];
