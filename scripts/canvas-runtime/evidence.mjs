const STOPWORDS = new Set([
  "what", "when", "how", "the", "this", "that", "and", "which", "from", "with",
  "for", "into", "about", "was", "were", "are", "can", "could", "make", "show",
  "explain", "timeline", "diagram", "compare", "please", "these", "there", "then",
  "why", "have", "had", "does", "used", "using", "work", "works", "zip", "zips",
]);

function decodeEntities(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function htmlToPlainText(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<\/(p|div|li|h[1-6]|tr|pre|blockquote|section)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function markdownToPlainText(md) {
  return md
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/^```[^\n]*\n?|\n?```$/g, ""))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function plainBody(zip) {
  if (!zip.body) return "";
  if (zip.bodyFormat === "html") return htmlToPlainText(zip.body);
  return markdownToPlainText(zip.body);
}

function zipHref(zip) {
  return zip.number != null ? `/zip/${zip.number}` : `/draft/${zip.slug}`;
}

function zipTitle(zip) {
  return zip.number != null ? `ZIP ${zip.number}: ${zip.title}` : `${zip.slug}: ${zip.title}`;
}

function metadataHeader(zip) {
  const parts = [
    zip.number != null ? `ZIP ${zip.number}` : zip.slug,
    zip.title,
    zip.statusRaw ? `Status: ${zip.statusRaw}` : "",
    zip.category ? `Category: ${zip.category}` : "",
    zip.created ? `Created: ${zip.created}` : "",
    zip.nuIds?.length ? `Network Upgrades: ${zip.nuIds.join(", ")}` : "",
    zip.citations?.length ? `Cites: ${zip.citations.map((n) => `ZIP ${n}`).join(", ")}` : "",
  ];
  return parts.filter(Boolean).join(" · ");
}

function bestExcerpt(text, terms, anchor, limit = 2000) {
  if (!text) return "";
  const lower = text.toLowerCase();
  let start = 0;

  if (anchor) {
    const cleanAnchor = anchor.toLowerCase().replace(/[-_]+/g, " ").trim();
    if (cleanAnchor.length >= 3) {
      const idx = lower.indexOf(cleanAnchor);
      if (idx >= 0) start = Math.max(0, idx - 120);
    }
  }

  if (start === 0 && terms.length > 0) {
    let bestPos = 0;
    let bestScore = 0;
    const step = 300;
    for (let pos = 0; pos < text.length; pos += step) {
      const slice = lower.slice(pos, pos + limit);
      let score = 0;
      for (const term of terms) {
        if (slice.includes(term)) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        bestPos = pos;
      }
    }
    if (bestScore > 0) start = bestPos;
  }

  if (start > 0) {
    const newline = text.indexOf("\n", Math.max(0, start - 80));
    if (newline >= 0 && newline <= start + 80) start = newline + 1;
  }

  return text.slice(start, start + limit).trim();
}

export function evidenceFor(page, question, selection, index) {
  const zips = index.zips || [];
  const nus = index.nus || [];
  const byNumber = new Map(zips.filter((z) => z.number != null).map((z) => [z.number, z]));

  const pathname = page.pathname || "/";
  const hash = (() => {
    try {
      return decodeURIComponent((page.hash || "").slice(1));
    } catch {
      return "";
    }
  })();

  let currentZip = null;
  let currentNu = null;
  const zipMatch = pathname.match(/^\/zip\/(\d+)\/?$/);
  const draftMatch = pathname.match(/^\/draft\/([^/]+)\/?$/);
  const nuMatch = pathname.match(/^\/nu\/([^/]+)\/?$/);

  if (zipMatch) currentZip = byNumber.get(Number(zipMatch[1])) || null;
  else if (draftMatch) currentZip = zips.find((z) => z.slug === decodeURIComponent(draftMatch[1])) || null;
  else if (nuMatch) currentNu = nus.find((n) => n.id.toLowerCase() === decodeURIComponent(nuMatch[1]).toLowerCase()) || null;

  const queryText = `${question} ${selection.slice(0, 200)}`;
  const explicitZipNums = new Set(
    [...queryText.matchAll(/\bzip[\s-]*(\d{1,4})\b/gi)].map((m) => Number(m[1])),
  );
  const terms = [...new Set((queryText.toLowerCase().match(/[a-z0-9]{3,}/g) || []))]
    .filter((word) => !STOPWORDS.has(word))
    .slice(0, 14);

  const scored = new Map();
  const addZip = (zip, score, anchor = "") => {
    if (!zip) return;
    const prev = scored.get(zip.id);
    if (!prev || score > prev.score) {
      scored.set(zip.id, { kind: "zip", zip, score: (prev?.score || 0) + score, anchor: anchor || prev?.anchor || "" });
    }
  };

  if (currentZip) {
    addZip(currentZip, 1_000_000, hash);
    for (const num of currentZip.citations || []) addZip(byNumber.get(num), 12);
    for (const num of currentZip.citedBy || []) addZip(byNumber.get(num), 8);
  }

  if (currentNu) {
    scored.set(`nu:${currentNu.id}`, { kind: "nu", nu: currentNu, score: 1_000_000 });
    for (const num of currentNu.zips || []) addZip(byNumber.get(num), 50);
  }

  for (const num of explicitZipNums) {
    addZip(byNumber.get(num), 100);
  }

  for (const nu of nus) {
    const hay = `${nu.id} ${nu.title} ${nu.notes || ""}`.toLowerCase();
    const hits = terms.filter((t) => hay.includes(t)).length;
    if (hits > 0) {
      const key = `nu:${nu.id}`;
      scored.set(key, { kind: "nu", nu, score: (scored.get(key)?.score || 0) + hits * 15 });
    }
  }

  for (const zip of zips) {
    const titleHay = `${zip.number ?? ""} ${zip.slug} ${zip.title} ${zip.statusRaw || ""} ${zip.category || ""} ${(zip.nuIds || []).join(" ")}`.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (titleHay.includes(term)) score += 10;
    }
    const bodyLower = (zip.body || "").toLowerCase();
    if (bodyLower) {
      for (const term of terms) {
        if (bodyLower.includes(term)) score += 2;
      }
    }
    if (score > 0) addZip(zip, score);
  }

  const ranked = [...scored.values()].sort((a, b) => b.score - a.score).slice(0, 9);

  return ranked.flatMap((entry) => {
    if (entry.kind === "nu") {
      const nu = entry.nu;
      const relatedZips = (nu.zips || [])
        .map((n) => byNumber.get(n))
        .filter(Boolean)
        .map((z) => `ZIP ${z.number}: ${z.title} (${z.statusRaw})`)
        .join("\n");
      const excerpt = [
        `${nu.title} (${nu.kind})`,
        nu.deploymentZip ? `Deployment ZIP: ZIP ${nu.deploymentZip}` : "",
        nu.notes || "",
        relatedZips ? `Included ZIPs:\n${relatedZips}` : "",
      ]
        .filter(Boolean)
        .join("\n")
        .slice(0, 2100);
      return [{ title: `Network Upgrade · ${nu.title}`, href: `/nu/${encodeURIComponent(nu.id)}`, excerpt }];
    }

    const zip = entry.zip;
    const header = metadataHeader(zip);
    const bodyText = plainBody(zip);
    const excerptBody = bestExcerpt(bodyText, terms, entry.anchor, 1850);
    const excerpt = [header, excerptBody].filter(Boolean).join("\n\n").slice(0, 2100);
    if (!excerpt.trim()) return [];
    const href = entry.anchor && zip === currentZip ? `${zipHref(zip)}#${entry.anchor}` : zipHref(zip);
    return [{ title: zipTitle(zip), href, excerpt }];
  });
}
