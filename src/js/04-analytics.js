/* =========================================================================
 * 2C. 7-DAY LEDGER & LONGITUDINAL INSIGHTS ENGINE
 * ========================================================================= */
const countActiveFriction = (rec) => {
  let count = 0;
  for (const v of Object.values(rec?.friction || {})) {
    if (v) count += 1;
  }
  return count;
};

const getDayFloor = (s, key, rec) => (rec && rec.floor > 0 ? rec.floor : getFloorForDate(s, key));

function buildLedgerDays(s, todayIso = localDateKey()) {
  const out = [];
  const baseDt = parseIsoDate(todayIso) || new Date();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dt = new Date(baseDt.getFullYear(), baseDt.getMonth(), baseDt.getDate() - offset);
    const key = localDateKey(dt);
    const rec = s.days[key] || null;
    const blocks = rec ? rec.blocks : 0;
    const floor = getDayFloor(s, key, rec);
    out.push({
      key, isToday: offset === 0,
      dow: dt.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2),
      dayNum: dt.getDate(), blocks, floor,
      focusMinutes: rec ? rec.focusMinutes : 0,
      floorMet: Boolean(rec) && blocks >= floor && floor > 0,
      hasActivity: blocks > 0 || (rec ? rec.focusMinutes > 0 : false),
      napFree: rec ? rec.napFree : (offset === 0),
      recoveryWins: rec ? rec.recoveryWins : 0
    });
  }
  return out;
}

function isDayEngaged(rec) {
  if (!rec) return false;
  return rec.blocks > 0 || rec.focusMinutes > 0 || rec.recoveryWins > 0 || rec.napFree === false || countActiveFriction(rec) > 0 || Boolean(rec.review);
}

function computePercentile(sortedNums, p) {
  if (!Array.isArray(sortedNums) || sortedNums.length === 0) return null;
  if (sortedNums.length === 1) return sortedNums[0];
  const idx = (sortedNums.length - 1) * Math.min(1, Math.max(0, p));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedNums[lo];
  return sortedNums[lo] + (sortedNums[hi] - sortedNums[lo]) * (idx - lo);
}

function summarizeRatingBucket(bucket) {
  return {
    count: bucket.count,
    avg: bucket.count > 0 ? Math.round((bucket.sum / bucket.count) * 10) / 10 : null
  };
}

function avgSessionRating(sessions) {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  let sum = 0;
  let count = 0;
  for (const sess of sessions) {
    if (isValidRating(sess.rating)) { sum += sess.rating; count += 1; }
  }
  return count > 0 ? Math.round((sum / count) * 10) / 10 : null;
}

function computeFloorStreaks(s, allDayKeys, todayIso) {
  let bestStreak = 0;
  let runStreak = 0;
  let prevMetKey = null;
  for (const k of allDayKeys) {
    if (k > todayIso) break;
    const rec = s.days[k];
    if (!rec) continue;
    const kFloor = getDayFloor(s, k, rec);
    if (!(kFloor > 0 && rec.blocks >= kFloor)) continue;
    if (prevMetKey && daysBetweenIso(prevMetKey, k) === 1) runStreak += 1;
    else runStreak = 1;
    if (runStreak > bestStreak) bestStreak = runStreak;
    prevMetKey = k;
  }

  let currentStreak = 0;
  const todayRec = s.days[todayIso];
  const todayFloor = getDayFloor(s, todayIso, todayRec);
  const todayMet = Boolean(todayRec && todayFloor > 0 && todayRec.blocks >= todayFloor);
  let cursor = todayMet ? todayIso : dateKeyOffset(todayIso, -1);
  while (true) {
    const rec = s.days[cursor];
    if (!rec) break;
    const floor = getDayFloor(s, cursor, rec);
    if (floor > 0 && rec.blocks >= floor) {
      currentStreak += 1;
      cursor = dateKeyOffset(cursor, -1);
    } else {
      break;
    }
  }
  return { currentStreak, bestStreak };
}

function buildHeatmapDays(s, todayIso, heatSpan) {
  const hSpan = heatSpan === 30 ? 30 : 90;
  const heatmapDays = [];
  let heatFloorsMet = 0;
  for (let off = hSpan - 1; off >= 0; off -= 1) {
    const key = dateKeyOffset(todayIso, -off);
    const dt = parseIsoDate(key);
    const rec = s.days[key] || null;
    const blocks = rec ? (rec.blocks || 0) : 0;
    const floor = getDayFloor(s, key, rec);
    const minutes = rec ? (rec.focusMinutes || 0) : 0;
    const floorMet = Boolean(rec && floor > 0 && blocks >= floor);
    if (floorMet) heatFloorsMet += 1;
    let level = 0;
    if (blocks > 0) {
      if (blocks > floor && floor > 0) level = 4;
      else if (floorMet) level = 3;
      else if (blocks * 2 >= floor) level = 2;
      else level = 1;
    } else if (minutes > 0) {
      level = 1;
    }
    heatmapDays.push({
      key,
      dow: (dt.getDay() + 6) % 7, // 0=Mon .. 6=Sun
      monthShort: dt.toLocaleDateString(undefined, { month: 'short' }),
      dayNum: dt.getDate(),
      isToday: off === 0,
      blocks,
      floor,
      minutes,
      floorMet,
      level,
      napFree: rec ? rec.napFree !== false : null,
      recoveryWins: rec ? (rec.recoveryWins || 0) : 0,
      avgRating: avgSessionRating(rec?.sessions),
      review: rec ? (rec.review || '') : ''
    });
  }
  return { hSpan, heatmapDays, heatFloorsMet };
}

function buildWeeklyBaseline(s, todayIso) {
  const last14Days = [];
  const thisWeek = { minutes: 0, blocks: 0, floorsMet: 0, activeDays: 0 };
  const prevWeek = { minutes: 0, blocks: 0, floorsMet: 0, activeDays: 0 };

  for (let off = 13; off >= 0; off -= 1) {
    const key = dateKeyOffset(todayIso, -off);
    const dt = parseIsoDate(key);
    const rec = s.days[key] || null;
    const blocks = rec ? (rec.blocks || 0) : 0;
    const minutes = rec ? (rec.focusMinutes || 0) : 0;
    const floor = getDayFloor(s, key, rec);
    const floorMet = Boolean(rec && floor > 0 && blocks >= floor);
    const hasFocus = minutes > 0 || blocks > 0;

    last14Days.push({
      key,
      dowShort: dt ? dt.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2) : '',
      monthShort: dt ? dt.toLocaleDateString(undefined, { month: 'short' }) : '',
      dayNum: dt ? dt.getDate() : 0,
      isToday: off === 0,
      blocks,
      minutes,
      floor,
      floorMet
    });

    const targetWk = off <= 6 ? thisWeek : prevWeek;
    targetWk.minutes += minutes;
    targetWk.blocks += blocks;
    if (floorMet) targetWk.floorsMet += 1;
    if (hasFocus) targetWk.activeDays += 1;
  }

  const deltaMinutes = thisWeek.minutes - prevWeek.minutes;
  const deltaFloors = thisWeek.floorsMet - prevWeek.floorsMet;
  const weeklyRecap = { thisWeek, prevWeek, deltaMinutes, deltaFloors };

  const active14Mins = last14Days.filter((d) => d.minutes > 0).map((d) => d.minutes).sort((a, b) => a - b);
  let usualBand = { ready: false, sampleDays: active14Mins.length, p25: null, p50: null, p75: null, weekAvgMin: 0, status: 'building' };
  if (active14Mins.length >= 3) {
    const p25 = Math.round(computePercentile(active14Mins, 0.25));
    const p50 = Math.round(computePercentile(active14Mins, 0.50));
    const p75 = Math.round(computePercentile(active14Mins, 0.75));
    const weekAvgMin = thisWeek.activeDays > 0 ? Math.round(thisWeek.minutes / thisWeek.activeDays) : 0;
    const status = thisWeek.activeDays === 0
      ? 'idle'
      : (weekAvgMin > p75 ? 'above' : (weekAvgMin < p25 ? 'below' : 'inside'));
    usualBand = { ready: true, sampleDays: active14Mins.length, p25, p50, p75, weekAvgMin, status };
  }
  return { last14Days, weeklyRecap, usualBand };
}

function buildDomainStaleness(s, allDayKeys, todayIso, activeGoal) {
  const lastTouchedByDomain = new Map();
  for (const k of allDayKeys) {
    if (k > todayIso) continue;
    const sessions = Array.isArray(s.days[k]?.sessions) ? s.days[k].sessions : [];
    for (const sess of sessions) {
      if (sess.domainId) lastTouchedByDomain.set(sess.domainId, k);
    }
  }
  return getActiveDomains(activeGoal).map((d) => {
    const lastKey = lastTouchedByDomain.get(d.id) || null;
    const daysAgo = lastKey ? Math.max(0, daysBetweenIso(lastKey, todayIso) ?? 0) : null;
    const isUnstarted = daysAgo === null;
    const isStale = daysAgo !== null && daysAgo >= STALE_THRESHOLD_DAYS;
    return { id: d.id, name: d.name, defaultPosture: d.defaultPosture, lastKey, daysAgo, isUnstarted, isStale };
  }).sort((a, b) => {
    if (a.isStale !== b.isStale) return a.isStale ? -1 : 1;
    if (a.isUnstarted !== b.isUnstarted) return a.isUnstarted ? -1 : 1;
    return (b.daysAgo ?? -1) - (a.daysAgo ?? -1);
  });
}

function buildPeriodSynthesis(s, ctx) {
  const {
    totalBlocks, totalMinutes, avgBlockMin, cuesActiveDays,
    activeGoal, goalAlloc, sessionMinsTotal,
    weeklyRecap, napFreeStat, napTakenStat,
    bestQualityHour, qualCount, staleness
  } = ctx;
  const { thisWeek, prevWeek, deltaFloors } = weeklyRecap;
  const vc = getVoiceCopy(s.voice);
  const mods = getRailModules(s);
  const synthParts = [];
  let synthTone = 'neutral';
  const activeGoalRow = goalAlloc.find((g) => g.id === activeGoal.id);
  const activeGoalPct = sessionMinsTotal > 0 ? Math.round(((activeGoalRow?.minutes || 0) / sessionMinsTotal) * 100) : null;

  if (totalBlocks === 0) {
    if (totalMinutes > 0) {
      synthParts.push(`${formatDurationCompact(totalMinutes)} of partial focus logged — reach 80% of a target block to build your daily floor.`);
    } else {
      synthParts.push(mods.cues && cuesActiveDays > 0
        ? vc.synthCuesActive(cuesActiveDays)
        : 'Quiet rear-view mirror ready — complete your first block in Focus to start building personal baselines.');
    }
  } else {
    if (activeGoalPct !== null && activeGoalPct < 55) {
      synthTone = 'terra';
      synthParts.push(activeGoalPct === 0
        ? `All ${formatDurationCompact(sessionMinsTotal)} logged went to parked targets while ${activeGoal.name} is active`
        : `${activeGoal.name} holds ${activeGoalPct}% of logged time`);
    } else if (prevWeek.activeDays > 0 && deltaFloors !== 0) {
      synthTone = deltaFloors > 0 ? 'sage' : 'neutral';
      synthParts.push(`Weekly floors ${deltaFloors > 0 ? `up +${deltaFloors}d` : `down ${deltaFloors}d`} (${thisWeek.floorsMet}/7)`);
    } else if (thisWeek.floorsMet > 0) {
      synthTone = 'sage';
      synthParts.push(`${thisWeek.floorsMet}/7 daily floors met this week`);
    } else {
      synthParts.push(`${formatDurationCompact(totalMinutes)} across ${totalBlocks} ${totalBlocks === 1 ? 'block' : 'blocks'} (avg ${avgBlockMin}m/block)`);
    }

    if (mods.sleep && napFreeStat.days > 0 && napTakenStat.days > 0) {
      const diff = (napFreeStat.blocks / napFreeStat.days) - (napTakenStat.blocks / napTakenStat.days);
      if (diff >= 0.3) {
        if (synthTone === 'neutral') synthTone = 'sage';
        synthParts.push(`nap-free days average +${diff.toFixed(1)} blk/d`);
      }
    } else if (bestQualityHour && qualCount >= 2) {
      if (synthTone === 'neutral') synthTone = 'sage';
      synthParts.push(`sharpest focus around ${bestQualityHour.span} (${bestQualityHour.avgRating.toFixed(1)}/5)`);
    }

    const topStale = staleness.find((d) => d.isStale);
    if (topStale) {
      synthParts.push(vc.synthRadarTop(topStale.name, topStale.daysAgo));
    }
  }
  return {
    text: synthParts.join(' · ') + (synthParts.length > 0 && !synthParts[synthParts.length - 1].endsWith('.') ? '.' : ''),
    tone: synthTone
  };
}

function computeInsights(s, rangeKey, todayIso, heatSpan = 90) {
  const allDayKeys = Object.keys(s.days).filter((k) => parseIsoDate(k)).sort();
  const earliestKey = allDayKeys.length > 0 ? allDayKeys[0] : todayIso;
  const spanDays = rangeKey === '7d' ? 7
    : rangeKey === '30d' ? 30
    : rangeKey === '90d' ? 90
    : Math.max(1, (daysBetweenIso(earliestKey, todayIso) ?? 0) + 1);
  const startKey = rangeKey === 'all' ? (earliestKey <= todayIso ? earliestKey : todayIso) : dateKeyOffset(todayIso, -(spanDays - 1));
  const windowKeys = allDayKeys.filter((k) => k >= startKey && k <= todayIso);

  let totalMinutes = 0;
  let totalBlocks = 0;
  let totalStanding = 0;
  let partialCount = 0;
  let partialMinutes = 0;
  let totalRecoveryWins = 0;
  let floorMetDays = 0;
  let engagedDays = 0;
  let cuesActiveDays = 0;

  const goalMap = new Map();
  const domainMap = new Map();
  const hourBuckets = Array.from({ length: 12 }, (_, idx) => ({
    idx,
    label: `${String(idx * 2).padStart(2, '0')}h`,
    span: `${String(idx * 2).padStart(2, '0')}:00–${String((idx * 2 + 2) % 24).padStart(2, '0')}:00`,
    focus: 0,
    recovery: 0,
    minutes: 0,
    ratingSum: 0,
    ratingCount: 0,
    avgRating: null
  }));

  const napFreeStat = { days: 0, blocks: 0, minutes: 0 };
  const napTakenStat = { days: 0, blocks: 0, minutes: 0 };
  const highFricMin = getHighFrictionMin(s);
  const highFricStat = { days: 0, blocks: 0, minutes: 0 };
  const lowFricStat = { days: 0, blocks: 0, minutes: 0 };
  let seatedMinutes = 0;
  let standingMinutes = 0;

  const ratingDist = [0, 0, 0, 0, 0];
  let qualSum = 0;
  let qualCount = 0;
  const qualPosture = { standing: { sum: 0, count: 0 }, seated: { sum: 0, count: 0 } };
  const qualNap = { napFree: { sum: 0, count: 0 }, napTaken: { sum: 0, count: 0 } };
  const qualSource = { timer: { sum: 0, count: 0 }, manual: { sum: 0, count: 0 }, recovery: { sum: 0, count: 0 } };
  const sourceMix = {
    timer: { count: 0, minutes: 0 },
    manual: { count: 0, minutes: 0 },
    recovery: { count: 0, minutes: 0 }
  };
  const goalById = new Map();
  const domainByKey = new Map();
  for (const g of s.goals) {
    goalById.set(g.id, g);
    for (const d of g.domains) domainByKey.set(`${g.id}::${d.id}`, d);
  }
  const weekdayMap = new Map(WEEKDAYS.map((wd) => {
    const rawTpl = s.weekdayFloors?.[wd.key];
    const hasTpl = Number.isInteger(rawTpl) && rawTpl >= 1 && rawTpl <= 16;
    return [wd.key, {
      key: wd.key, short: wd.short, name: wd.name,
      days: 0, activeDays: 0, floorsMet: 0, minutes: 0, blocks: 0,
      configuredFloor: hasTpl ? rawTpl : (s.dailyFloor || 4),
      isCustomFloor: hasTpl
    }];
  }));

  for (const k of windowKeys) {
    const rec = s.days[k];
    if (!rec) continue;
    const engaged = isDayEngaged(rec);
    const dayBlocks = rec.blocks || 0;
    const dayMins = rec.focusMinutes || 0;
    const dayFloor = getDayFloor(s, k, rec);
    const fricCount = countActiveFriction(rec);

    totalMinutes += dayMins;
    totalBlocks += dayBlocks;
    totalStanding += rec.standingBlocks || 0;
    totalRecoveryWins += rec.recoveryWins || 0;

    if (fricCount > 0) cuesActiveDays += 1;

    if (engaged) {
      engagedDays += 1;
      if (dayBlocks >= dayFloor && dayFloor > 0) floorMetDays += 1;
      const napBucket = rec.napFree !== false ? napFreeStat : napTakenStat;
      napBucket.days += 1;
      napBucket.blocks += dayBlocks;
      napBucket.minutes += dayMins;

      const fricBucket = fricCount >= highFricMin ? highFricStat : lowFricStat;
      fricBucket.days += 1;
      fricBucket.blocks += dayBlocks;
      fricBucket.minutes += dayMins;

      const wdDt = parseIsoDate(k);
      const wdEntry = wdDt ? weekdayMap.get(String(wdDt.getDay())) : null;
      if (wdEntry) {
        wdEntry.days += 1;
        if (dayBlocks > 0 || dayMins > 0) wdEntry.activeDays += 1;
        if (dayBlocks >= dayFloor && dayFloor > 0) wdEntry.floorsMet += 1;
        wdEntry.minutes += dayMins;
        wdEntry.blocks += dayBlocks;
      }
    }

    const sessions = Array.isArray(rec.sessions) ? rec.sessions : [];
    for (const sess of sessions) {
      const mins = Math.max(0, Number(sess.minutes) || 0);
      const labels = resolveSessionLabels(sess, s, goalById, domainByKey);
      const gKey = sess.goalId || `name:${sess.goalName || 'Focus'}`;
      const dKey = sess.domainId || `${gKey}::${sess.domainName || 'Core Focus'}`;

      if (!goalMap.has(gKey)) {
        goalMap.set(gKey, { id: gKey, name: labels.goalName, kind: labels.goalKind, status: labels.goalStatus, minutes: 0, blocks: 0 });
      }
      const gAgg = goalMap.get(gKey);
      gAgg.minutes += mins;
      if (!sess.isPartial) gAgg.blocks += 1;

      if (!domainMap.has(dKey)) {
        domainMap.set(dKey, {
          id: dKey, domainId: sess.domainId || '', goalId: sess.goalId || '',
          goalName: labels.goalName, name: labels.domainName,
          minutes: 0, blocks: 0, ratingSum: 0, ratingCount: 0, avgRating: null
        });
      }
      const dAgg = domainMap.get(dKey);
      dAgg.minutes += mins;
      if (!sess.isPartial) dAgg.blocks += 1;

      if (sess.posture === 'standing') standingMinutes += mins;
      else seatedMinutes += mins;

      const srcKey = sess.isRecovery ? 'recovery' : (sess.isManual ? 'manual' : 'timer');
      if (sess.isPartial) {
        partialCount += 1;
        partialMinutes += mins;
      } else {
        sourceMix[srcKey].count += 1;
        sourceMix[srcKey].minutes += mins;
      }
      const hasRating = isValidRating(sess.rating);
      if (hasRating) {
        ratingDist[sess.rating - 1] += 1;
        qualSum += sess.rating;
        qualCount += 1;
        dAgg.ratingSum += sess.rating;
        dAgg.ratingCount += 1;
        const pBucket = sess.posture === 'standing' ? qualPosture.standing : qualPosture.seated;
        pBucket.sum += sess.rating;
        pBucket.count += 1;
        const nBucket = rec.napFree !== false ? qualNap.napFree : qualNap.napTaken;
        nBucket.sum += sess.rating;
        nBucket.count += 1;
        qualSource[srcKey].sum += sess.rating;
        qualSource[srcKey].count += 1;
      }
      const hr = parseSessionHour(sess);
      if (hr !== null) {
        const b = hourBuckets[Math.floor(hr / 2)];
        if (sess.isRecovery) b.recovery += 1;
        else b.focus += 1;
        b.minutes += mins;
        if (hasRating) {
          b.ratingSum += sess.rating;
          b.ratingCount += 1;
        }
      }
    }
  }

  let bestQualityHour = null;
  for (const b of hourBuckets) {
    if (b.ratingCount > 0) {
      b.avgRating = Math.round((b.ratingSum / b.ratingCount) * 10) / 10;
      const beatsExisting = !bestQualityHour
        || (b.ratingCount >= 2 && bestQualityHour.ratingCount < 2)
        || ((b.ratingCount >= 2) === (bestQualityHour.ratingCount >= 2)
          && (b.avgRating > bestQualityHour.avgRating || (b.avgRating === bestQualityHour.avgRating && b.ratingCount > bestQualityHour.ratingCount)));
      if (beatsExisting) bestQualityHour = b;
    }
  }

  const { currentStreak, bestStreak } = computeFloorStreaks(s, allDayKeys, todayIso);
  const { hSpan, heatmapDays, heatFloorsMet } = buildHeatmapDays(s, todayIso, heatSpan);
  const { last14Days, weeklyRecap, usualBand } = buildWeeklyBaseline(s, todayIso);

  const goalAlloc = Array.from(goalMap.values()).sort((a, b) => b.minutes - a.minutes || b.blocks - a.blocks);
  const domainAlloc = Array.from(domainMap.values()).map((d) => ({
    ...d,
    avgRating: d.ratingCount > 0 ? Math.round((d.ratingSum / d.ratingCount) * 10) / 10 : null
  })).sort((a, b) => b.minutes - a.minutes || b.blocks - a.blocks);
  const sessionMinsTotal = goalAlloc.reduce((acc, g) => acc + g.minutes, 0);
  const seatedBlocks = Math.max(0, totalBlocks - totalStanding);
  const fullBlockMinutes = Math.max(0, totalMinutes - partialMinutes);
  const avgBlockMin = totalBlocks > 0 ? Math.round(fullBlockMinutes / totalBlocks) : 0;

  const domainQuality = domainAlloc
    .filter((d) => d.ratingCount > 0)
    .sort((a, b) => (b.avgRating - a.avgRating) || (b.ratingCount - a.ratingCount));

  const focusQuality = {
    ratedCount: qualCount,
    avgRating: qualCount > 0 ? Math.round((qualSum / qualCount) * 10) / 10 : null,
    dist: ratingDist,
    byPosture: {
      standing: summarizeRatingBucket(qualPosture.standing),
      seated: summarizeRatingBucket(qualPosture.seated)
    },
    byNap: {
      napFree: summarizeRatingBucket(qualNap.napFree),
      napTaken: summarizeRatingBucket(qualNap.napTaken)
    },
    bySource: {
      timer: summarizeRatingBucket(qualSource.timer),
      manual: summarizeRatingBucket(qualSource.manual),
      recovery: summarizeRatingBucket(qualSource.recovery)
    },
    byDomain: domainQuality,
    bestHour: bestQualityHour
  };

  const weekdayProfile = WEEKDAYS.map((wd) => {
    const w = weekdayMap.get(wd.key);
    return {
      ...w,
      avgMinutes: w.days > 0 ? Math.round(w.minutes / w.days) : 0,
      avgBlocks: w.days > 0 ? Math.round((w.blocks / w.days) * 10) / 10 : 0,
      floorHitPct: w.days > 0 ? Math.round((w.floorsMet / w.days) * 100) : null
    };
  });

  const recentReviews = [];
  for (let i = allDayKeys.length - 1; i >= 0 && recentReviews.length < 8; i -= 1) {
    const k = allDayKeys[i];
    if (k > todayIso) continue;
    const rec = s.days[k];
    if (!rec || !rec.review) continue;
    const floor = getDayFloor(s, k, rec);
    const blocks = rec.blocks || 0;
    recentReviews.push({
      key: k,
      review: rec.review,
      blocks,
      floor,
      minutes: rec.focusMinutes || 0,
      floorMet: floor > 0 && blocks >= floor,
      avgRating: avgSessionRating(rec.sessions)
    });
  }

  const activeGoal = getActiveGoal(s);
  const staleness = buildDomainStaleness(s, allDayKeys, todayIso, activeGoal);
  const synthesis = buildPeriodSynthesis(s, {
    totalBlocks, totalMinutes, avgBlockMin, cuesActiveDays,
    activeGoal, goalAlloc, sessionMinsTotal,
    weeklyRecap, napFreeStat, napTakenStat,
    bestQualityHour, qualCount, staleness
  });

  return {
    rangeKey,
    startKey,
    todayIso,
    spanDays,
    totalMinutes,
    totalBlocks,
    totalStanding,
    seatedBlocks,
    standingMinutes,
    seatedMinutes,
    totalRecoveryWins,
    engagedDays,
    floorMetDays,
    floorHitPct: engagedDays > 0 ? Math.round((floorMetDays / engagedDays) * 100) : null,
    currentStreak,
    bestStreak,
    goalAlloc,
    domainAlloc,
    sessionMinsTotal,
    heatmapDays,
    heatSpan: hSpan,
    heatFloorsMet,
    hourBuckets,
    correlations: {
      napFree: napFreeStat,
      napTaken: napTakenStat,
      highFric: highFricStat,
      lowFric: lowFricStat
    },
    avgBlockMin,
    partialCount,
    sourceMix,
    weeklyRecap,
    usualBand,
    last14Days,
    weekdayProfile,
    recentReviews,
    focusQuality,
    staleness,
    synthesis,
    activeGoal
  };
}
