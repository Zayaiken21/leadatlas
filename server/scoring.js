// Explainable website opportunity score (0-100).

export const WEBSITE_BASE = {
  no_website: 55,
  inaccessible: 60,
  technical_error: 55,
  social_only: 50,
  directory_only: 50,
  needs_improvement: 35,
  website_status_uncertain: 10,
  official_verified: 0,
  unchecked: 0,
};

export function classifyScore(score) {
  if (score >= 90) return "excellent_opportunity";
  if (score >= 75) return "high_opportunity";
  if (score >= 60) return "potential_opportunity";
  if (score >= 40) return "needs_additional_research";
  return "low_priority";
}

export function scoreOpportunity({
  websiteStatus,
  mobileOk,
  performanceScore,
  hasOnlineBooking,
  hasContactChannel,
  activityStatus,
  activityConfidence,
  noWebsiteConfidence = "unverified",
}) {
  if (!(websiteStatus in WEBSITE_BASE)) {
    throw new Error(`Unknown website status: ${websiteStatus}`);
  }

  const notes = [];
  let score = WEBSITE_BASE[websiteStatus];
  notes.push(`Website status '${websiteStatus}' contributes ${score} points`);

  if (websiteStatus === "no_website") {
    if (noWebsiteConfidence === "high") {
      score += 10;
      notes.push("Absence of a website confirmed by two independent methods (+10)");
    } else {
      score -= 15;
      notes.push("Absence of a website not independently confirmed (-15)");
    }
  }
  if (mobileOk === false) {
    score += 10;
    notes.push("Mobile usability problem detected (+10)");
  }
  if (performanceScore != null && performanceScore < 50) {
    score += 10;
    notes.push(`Performance score ${performanceScore} is below 50 (+10)`);
  }
  if (!hasOnlineBooking) {
    score += 8;
    notes.push("No online booking detected (+8)");
  }
  if (hasContactChannel) {
    score += 5;
    notes.push("Public phone or email available (+5)");
  } else {
    score -= 10;
    notes.push("No public phone or email available (-10)");
  }

  if (activityStatus === "permanently_closed" || activityStatus === "duplicate") {
    score = 0;
    notes.push(`Business is '${activityStatus}'; score set to 0`);
  } else if (activityStatus === "temporarily_closed") {
    score = Math.min(score, 39);
    notes.push("Temporarily closed; capped at 39");
  } else if (activityStatus === "activity_uncertain") {
    score = Math.min(score, 59);
    notes.push(`Activity uncertain (confidence ${Number(activityConfidence).toFixed(2)}); capped at 59`);
  }

  score = Math.max(0, Math.min(100, score));
  return { score, classification: classifyScore(score), explanations: notes };
}
