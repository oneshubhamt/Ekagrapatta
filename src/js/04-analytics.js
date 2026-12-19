function buildLedgerDays(s) {
  const out = [];
  const now = new Date();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = localDateKey(dt);
    const rec = s.days[key] || null;
    const blocks = rec ? rec.blocks : 0;
    const floor = rec ? rec.floor : getFloorForDate(s, key);
    out.push({
      key, isToday: offset === 0,
      dow: dt.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2),
      dayNum: dt.getDate(), blocks, floor,
      focusMinutes: rec ? rec.focusMinutes : 0,
      floorMet: Boolean(rec) && blocks >= floor && floor > 0,
      hasActivity: blocks > 0,
      napFree: rec ? rec.napFree : (offset === 0),
      recoveryWins: rec ? rec.recoveryWins : 0
    });
  }
  return out;
}

function isDayEngaged(rec) {
  if (!rec) return false;
  const fCount = Object.values(rec.friction || {}).filter(Boolean).length;
  return rec.blocks > 0 || rec.focusMinutes > 0 || rec.recoveryWins > 0 || rec.napFree === false || fCount > 0 || Boolean(rec.review);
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
  let totalRecoverySessions = 0;
  let totalRecoveryWins = 0;
  let floorMetDays = 0;
  let engagedDays = 0;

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
  const highFricStat = { days: 0, blocks: 0, minutes: 0 };
  const lowFricStat = { days: 0, blocks: 0, minutes: 0 };
  let seatedMinutes = 0;
  let standingMinutes = 0;

  // Focus Quality Breakdown accumulators (within selected timeframe)
  const ratingDist = [0, 0, 0, 0, 0];
  let qualSum = 0;
  let qualCount = 0;
  let totalSessionsInWindow = 0;
  const qualPosture = { standing: { sum: 0, count: 0 }, seated: { sum: 0, count: 0 } };
  const qualNap = { napFree: { sum: 0, count: 0 }, napTaken: { sum: 0, count: 0 } };
  const qualSource = { timer: { sum: 0, count: 0 }, manual: { sum: 0, count: 0 }, recovery: { sum: 0, count: 0 } };
  const sourceMix = {
    timer: { count: 0, minutes: 0 },
    manual: { count: 0, minutes: 0 },
    recovery: { count: 0, minutes: 0 }
  };
  const weekdayMap = new Map(WEEKDAYS.map((wd) => [wd.key, {
    key: wd.key, short: wd.short, name: wd.name,
    days: 0, activeDays: 0, floorsMet: 0, minutes: 0, blocks: 0,
    configuredFloor: Number.isInteger(s.weekdayFloors?.[wd.key]) ? s.weekdayFloors[wd.key] : (s.dailyFloor || 4),
    isCustomFloor: Number.isInteger(s.weekdayFloors?.[wd.key])
  }]));

  for (const k of windowKeys) {
    const rec = s.days[k];
    if (!rec) continue;
    const engaged = isDayEngaged(rec);
    const dayBlocks = rec.blocks || 0;
    const dayMins = rec.focusMinutes || 0;
    const dayFloor = rec.floor || getFloorForDate(s, k);
    const fricCount = Object.values(rec.friction || {}).filter(Boolean).length;

    totalMinutes += dayMins;
    totalBlocks += dayBlocks;
    totalStanding += rec.standingBlocks || 0;
    totalRecoveryWins += rec.recoveryWins || 0;

    if (engaged) {
      engagedDays += 1;
      if (dayBlocks >= dayFloor && dayFloor > 0) floorMetDays += 1;
      const napBucket = rec.napFree !== false ? napFreeStat : napTakenStat;
      napBucket.days += 1;
      napBucket.blocks += dayBlocks;
      napBucket.minutes += dayMins;

      const fricBucket = fricCount >= HIGH_FRICTION_MIN ? highFricStat : lowFricStat;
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
      const liveGoal = sess.goalId ? findGoalById(sess.goalId, s) : null;
      const liveDom = (sess.goalId && sess.domainId) ? findDomainById(sess.goalId, sess.domainId, s) : null;
      const gKey = sess.goalId || `name:${sess.goalName || 'Focus'}`;
      const gName = liveGoal ? liveGoal.name : (sess.goalName || 'Focus');
      const gStatus = liveGoal ? liveGoal.status : 'archived';
      const gKind = liveGoal ? liveGoal.kind : 'goal';
      const dKey = sess.domainId || `${gKey}::${sess.domainName || 'Core Focus'}`;
      const dName = liveDom ? liveDom.name : (sess.domainName || 'Core Focus');

      if (!goalMap.has(gKey)) goalMap.set(gKey, { id: gKey, name: gName, kind: gKind, status: gStatus, minutes: 0, blocks: 0 });
      const gAgg = goalMap.get(gKey);
      gAgg.minutes += mins;
      gAgg.blocks += 1;

      if (!domainMap.has(dKey)) {
        domainMap.set(dKey, {
          id: dKey,
          domainId: sess.domainId || '',
          goalId: sess.goalId || '',
          goalName: gName,
          name: dName,
          minutes: 0,
          blocks: 0,
          ratingSum: 0,
          ratingCount: 0,
          avgRating: null
        });
      }
      const dAgg = domainMap.get(dKey);
      dAgg.minutes += mins;
      dAgg.blocks += 1;

      if (sess.posture === 'standing') standingMinutes += mins;
      else seatedMinutes += mins;

      totalSessionsInWindow += 1;
      const srcKey = sess.isRecovery ? 'recovery' : (sess.isManual ? 'manual' : 'timer');
      sourceMix[srcKey].count += 1;
      sourceMix[srcKey].minutes += mins;
      if (sess.isRecovery) totalRecoverySessions += 1;
      const hasRating = typeof sess.rating === 'number' && Number.isInteger(sess.rating) && sess.rating >= 1 && sess.rating <= 5;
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

  // Full-history Floor Streaks (current & best)
  let bestStreak = 0;
  let runStreak = 0;
  let prevMetKey = null;
  for (const k of allDayKeys) {
    if (k > todayIso) break;
    const rec = s.days[k];
    const kFloor = rec ? (rec.floor || getFloorForDate(s, k)) : 0;
    const met = Boolean(rec && kFloor > 0 && rec.blocks >= kFloor);
    if (!met) continue;
    if (prevMetKey && daysBetweenIso(prevMetKey, k) === 1) runStreak += 1;
    else runStreak = 1;
    if (runStreak > bestStreak) bestStreak = runStreak;
    prevMetKey = k;
  }

  let currentStreak = 0;
  const todayRec = s.days[todayIso];
  const todayFloor = todayRec ? (todayRec.floor || getFloorForDate(s, todayIso)) : getFloorForDate(s, todayIso);
  const todayMet = Boolean(todayRec && todayFloor > 0 && todayRec.blocks >= todayFloor);
  let cursor = todayMet ? todayIso : dateKeyOffset(todayIso, -1);
  while (true) {
    const rec = s.days[cursor];
    const floor = rec ? (rec.floor || getFloorForDate(s, cursor)) : 0;
    if (rec && floor > 0 && rec.blocks >= floor) {
      currentStreak += 1;
      cursor = dateKeyOffset(cursor, -1);
    } else {
      break;
    }
  }

  // 30/90-Day Paper-and-Ink Heatmap (ending today)
  const hSpan = heatSpan === 30 ? 30 : 90;
  const heatmapDays = [];
  let heatFloorsMet = 0;
  for (let off = hSpan - 1; off >= 0; off -= 1) {
    const key = dateKeyOffset(todayIso, -off);
    const dt = parseIsoDate(key);
    const rec = s.days[key] || null;
    const blocks = rec ? (rec.blocks || 0) : 0;
    const floor = rec ? (rec.floor || getFloorForDate(s, key)) : getFloorForDate(s, key);
    const minutes = rec ? (rec.focusMinutes || 0) : 0;
    const floorMet = Boolean(rec && floor > 0 && blocks >= floor);
    if (floorMet) heatFloorsMet += 1;
    let level = 0;
    if (blocks > 0) {
      if (blocks > floor && floor > 0) level = 4;
      else if (floorMet) level = 3;
      else if (blocks * 2 >= floor) level = 2;
      else level = 1;
    }
    const daySess = Array.isArray(rec?.sessions) ? rec.sessions : [];
    const rated = daySess.filter((sess) => typeof sess.rating === 'number' && sess.rating >= 1 && sess.rating <= 5);
    const avgRating = rated.length > 0
      ? Math.round((rated.reduce((acc, sess) => acc + sess.rating, 0) / rated.length) * 10) / 10
      : null;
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
      avgRating,
      review: rec ? (rec.review || '') : ''
    });
  }

  // Rolling 14-Day Usual Baseline Band (p25–p75) & Weekly Floor/Minutes Recap (last 7d vs prior 7d)
  const last14Days = [];
  const thisWeek = { minutes: 0, blocks: 0, floorsMet: 0, activeDays: 0, ratedSum: 0, ratedCount: 0, avgRating: null };
  const prevWeek = { minutes: 0, blocks: 0, floorsMet: 0, activeDays: 0 };

  for (let off = 13; off >= 0; off -= 1) {
    const key = dateKeyOffset(todayIso, -off);
    const dt = parseIsoDate(key);
    const rec = s.days[key] || null;
    const blocks = rec ? (rec.blocks || 0) : 0;
    const minutes = rec ? (rec.focusMinutes || 0) : 0;
    const floor = rec ? (rec.floor || getFloorForDate(s, key)) : getFloorForDate(s, key);
    const floorMet = Boolean(rec && floor > 0 && blocks >= floor);
    const hasStudy = minutes > 0 || blocks > 0;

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
    if (hasStudy) targetWk.activeDays += 1;
    if (off <= 6 && rec && Array.isArray(rec.sessions)) {
      for (const sess of rec.sessions) {
        if (typeof sess.rating === 'number' && sess.rating >= 1 && sess.rating <= 5) {
          thisWeek.ratedSum += sess.rating;
          thisWeek.ratedCount += 1;
        }
      }
    }
  }
  if (thisWeek.ratedCount > 0) {
    thisWeek.avgRating = Math.round((thisWeek.ratedSum / thisWeek.ratedCount) * 10) / 10;
  }

  const deltaMinutes = thisWeek.minutes - prevWeek.minutes;
  const deltaFloors = thisWeek.floorsMet - prevWeek.floorsMet;
  const deltaPct = prevWeek.minutes > 0 ? Math.round((deltaMinutes / prevWeek.minutes) * 100) : null;
  const weeklyRecap = { thisWeek, prevWeek, deltaMinutes, deltaFloors, deltaPct };

  const active14Mins = last14Days.filter((d) => d.minutes > 0).map((d) => d.minutes).sort((a, b) => a - b);
  const active14Blocks = last14Days.filter((d) => d.blocks > 0).map((d) => d.blocks).sort((a, b) => a - b);
  let usualBand = { ready: false, sampleDays: active14Mins.length, p25: null, p50: null, p75: null, blocksP50: null, weekAvgMin: 0, status: 'building' };
  if (active14Mins.length >= 3) {
    const p25 = Math.round(computePercentile(active14Mins, 0.25));
    const p50 = Math.round(computePercentile(active14Mins, 0.50));
    const p75 = Math.round(computePercentile(active14Mins, 0.75));
    const blocksP50 = Math.round((computePercentile(active14Blocks, 0.50) || 0) * 10) / 10;
    const weekAvgMin = thisWeek.activeDays > 0 ? Math.round(thisWeek.minutes / thisWeek.activeDays) : 0;
    const status = thisWeek.activeDays === 0
      ? 'idle'
      : (weekAvgMin > p75 ? 'above' : (weekAvgMin < p25 ? 'below' : 'inside'));
    usualBand = { ready: true, sampleDays: active14Mins.length, p25, p50, p75, blocksP50, weekAvgMin, status };
  }

  const goalAlloc = Array.from(goalMap.values()).sort((a, b) => b.minutes - a.minutes || b.blocks - a.blocks);
  const domainAlloc = Array.from(domainMap.values()).map((d) => ({
    ...d,
    avgRating: d.ratingCount > 0 ? Math.round((d.ratingSum / d.ratingCount) * 10) / 10 : null
  })).sort((a, b) => b.minutes - a.minutes || b.blocks - a.blocks);
  const sessionMinsTotal = goalAlloc.reduce((acc, g) => acc + g.minutes, 0);
  const seatedBlocks = Math.max(0, totalBlocks - totalStanding);
  const avgBlockMin = totalBlocks > 0 ? Math.round(totalMinutes / totalBlocks) : 0;

  const domainQuality = domainAlloc
    .filter((d) => d.ratingCount > 0)
    .sort((a, b) => (b.avgRating - a.avgRating) || (b.ratingCount - a.ratingCount));

  const focusQuality = {
    ratedCount: qualCount,
    totalSessions: totalSessionsInWindow,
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

  // Weekday Rhythm (Mon–Sun profile across selected timeframe)
  const weekdayProfile = WEEKDAYS.map((wd) => {
    const w = weekdayMap.get(wd.key);
    return {
      ...w,
      avgMinutes: w.days > 0 ? Math.round(w.minutes / w.days) : 0,
      avgBlocks: w.days > 0 ? Math.round((w.blocks / w.days) * 10) / 10 : 0,
      floorHitPct: w.days > 0 ? Math.round((w.floorsMet / w.days) * 100) : null
    };
  });

  // Recent Day Reflections (latest 1-line Day Reviews, full history up to today)
  const recentReviews = [];
  for (let i = allDayKeys.length - 1; i >= 0 && recentReviews.length < 8; i -= 1) {
    const k = allDayKeys[i];
    if (k > todayIso) continue;
    const rec = s.days[k];
    if (!rec || !rec.review) continue;
    const floor = rec.floor || getFloorForDate(s, k);
    const blocks = rec.blocks || 0;
    const daySess = Array.isArray(rec.sessions) ? rec.sessions : [];
    const rated = daySess.filter((sess) => typeof sess.rating === 'number' && sess.rating >= 1 && sess.rating <= 5);
    recentReviews.push({
      key: k,
      review: rec.review,
      blocks,
      floor,
      minutes: rec.focusMinutes || 0,
      floorMet: floor > 0 && blocks >= floor,
      avgRating: rated.length > 0 ? Math.round((rated.reduce((a, b) => a + b.rating, 0) / rated.length) * 10) / 10 : null
    });
  }

  // Domain Staleness Radar (full history scan — separates New/Unstarted vs genuinely Stale)
  const lastTouchedByDomain = new Map();
  for (const k of allDayKeys) {
    if (k > todayIso) continue;
    const sessions = Array.isArray(s.days[k]?.sessions) ? s.days[k].sessions : [];
    for (const sess of sessions) {
      if (sess.domainId) lastTouchedByDomain.set(sess.domainId, k);
    }
  }
  const activeGoal = getActiveGoal(s);
  const staleness = getActiveDomains(activeGoal).map((d) => {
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

  // 1-Line Period Synthesis ("Rear-View Takeaway")
  const synthParts = [];
  let synthTone = 'neutral';
  const activeGoalRow = goalAlloc.find((g) => g.id === activeGoal.id);
  const activeGoalPct = sessionMinsTotal > 0 ? Math.round(((activeGoalRow?.minutes || 0) / sessionMinsTotal) * 100) : null;

  if (totalBlocks === 0) {
    synthParts.push(engagedDays > 0
      ? `Guardrails active across ${engagedDays} ${engagedDays === 1 ? 'day' : 'days'} — complete your first focus block to unlock pace & allocation insights.`
      : 'Quiet rear-view mirror ready — complete your first block in Focus to start building personal baselines.');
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
      synthParts.push(`${thisWeek.floorsMet}/7 daily floors locked this week`);
    } else if (totalBlocks > 0) {
      synthParts.push(`${formatDurationCompact(totalMinutes)} across ${totalBlocks} ${totalBlocks === 1 ? 'block' : 'blocks'} (avg ${avgBlockMin}m/block)`);
    }

    if (napFreeStat.days > 0 && napTakenStat.days > 0) {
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
      synthParts.push(`${topStale.name} untouched for ${topStale.daysAgo}d`);
    }
  }
  const synthesis = {
    text: synthParts.join(' · ') + (synthParts.length > 0 && !synthParts[synthParts.length - 1].endsWith('.') ? '.' : ''),
    tone: synthTone
  };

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
    totalRecoverySessions,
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
