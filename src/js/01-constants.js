/* =========================================================================
 * 1. CONSTANTS & DEFAULTS (Clean v1 Schema / Ekagra Patta va2 — Zero Migration Shims)
 * ========================================================================= */
const APP_VERSION = 'a2';
const SCHEMA_VERSION = 1;
const IDB_NAME = 'ekagrapatta_db';
const IDB_VERSION = 1;
const STORE_META = 'meta';
const STORE_GOALS = 'goals';
const STORE_DAYS = 'days';
const STORE_NOTES = 'notes';
const META_KEY = 'settings';
const SCRATCH_KEY = 'scratch';
const JOURNAL_KEY = `ekagrapatta.v${SCHEMA_VERSION}.journal`;
const NOTE_WAL_KEY = `ekagrapatta.v${SCHEMA_VERSION}.notes.wal`;
const LIVE_KEY = `ekagrapatta.v${SCHEMA_VERSION}.live`;
const THEME_HINT_KEY = `ekagrapatta.v${SCHEMA_VERSION}.theme`;
const STALE_THRESHOLD_DAYS = 5;
const HIGH_FRICTION_MIN = 5;
const FALLBACK_MAX_DAYS = 14;
const WAL_MAX_BYTES = 160000;
const NOTE_WAL_MAX_BYTES = 80000;
const NOTE_DEBOUNCE_MS = 400;
const NOTE_MAX_CHARS = 50000;
const LIVE_MAX_STALE_MS = 12 * 3600 * 1000;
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
  { id: 'rebuild',  label: '15/5 Rebuild',  focus: 15, rest: 5 },
  { id: 'classic',  label: '25/5 Classic',  focus: 25, rest: 5 },
  { id: 'stretch',  label: '35/5 Stretch',  focus: 35, rest: 5 },
  { id: 'deep',     label: '50/10 Deep',    focus: 50, rest: 10 }
];

const REST_ACTIVITIES = [
  { id: 'pace',     title: 'Leave Chair & Pace',        desc: 'Step away from the desk. Walk laps around the room, hallway, or balcony until the chime.' },
  { id: 'shakeout', title: 'Short Physical Shake-Out',  desc: 'Do 10–15 push-ups, shoulder rolls, or a standing back stretch to reset blood flow.' },
  { id: 'eyes',     title: 'Far-Distance Eye Rest',     desc: 'Stand by a window and look at distant trees, buildings, or the sky to unfocus your eyes.' },
  { id: 'water',    title: 'Water & Cold Face Splash',  desc: 'Drink a full glass of water and splash cold water on your face to clear sluggishness.' },
  { id: 'chore',    title: 'Mindless Micro-Chore',      desc: 'Refill your water bottle, straighten your desk, or put away 3 stray items. No planning.' }
];

const FRICTION_RULES = [
  { id: 'bed_out',     text: 'Bed out of play (pillows stowed / blanket folded / bag on mattress)' },
  { id: 'no_screens',  text: 'Zero screens on the mattress' },
  { id: 'phone_away',  text: 'Phone physically in another room / zipped bag' },
  { id: 'apps_block',  text: 'YouTube & Instagram uninstalled / browser feed blocker active' },
  { id: 'light_shoes', text: 'Bright overhead light on & indoor footwear worn at desk' },
  { id: 'stand_ready', text: 'Standing stack / clear floor space ready for reading blocks' },
  { id: 'first_hour',  text: 'Protected first hour of morning (no YT/IG)' }
];

const STARTER_GOALS = [
  {
    id: 'goal_xat', kind: 'goal', name: 'XAT 2027',
    targetDate: '2027-01-03', tentative: '85–90% Focus', status: 'active',
    domains: [
      { id: 'dom_xat_dm',   name: 'Decision Making', defaultPosture: 'seated',   archived: false },
      { id: 'dom_xat_qa',   name: 'Quant & DI',      defaultPosture: 'seated',   archived: false },
      { id: 'dom_xat_valr', name: 'VALR',            defaultPosture: 'standing', archived: false },
      { id: 'dom_xat_mock', name: 'Mock Analysis',   defaultPosture: 'seated',   archived: false }
    ]
  },
  {
    id: 'goal_pgdba', kind: 'goal', name: 'PGDBA 2027',
    targetDate: '2027-03-28', tentative: 'Expected Mar 2027', status: 'parked',
    domains: [
      { id: 'dom_pg_math', name: 'Calculus & Algebra', defaultPosture: 'seated',   archived: false },
      { id: 'dom_pg_di',   name: 'Data Interpretation', defaultPosture: 'seated',  archived: false },
      { id: 'dom_pg_rev',  name: 'Formula Revision',    defaultPosture: 'standing', archived: false }
    ]
  },
  {
    id: 'goal_ifos', kind: 'goal', name: 'UPSC IFoS Prelims 2027',
    targetDate: '2027-05-23', tentative: 'Light maintenance', status: 'parked',
    domains: [
      { id: 'dom_ifos_gs',  name: 'GS & Environment', defaultPosture: 'standing', archived: false },
      { id: 'dom_ifos_pyq', name: 'Prelims PYQs',     defaultPosture: 'seated',   archived: false },
      { id: 'dom_ifos_opt', name: 'Optional Notes',   defaultPosture: 'standing', archived: false }
    ]
  }
];
