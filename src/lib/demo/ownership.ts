type Claim = { id: string; seedFingerprint: string };
type Advance = {
  claimId: string;
  revision: number;
  beforeFingerprint: string;
  afterFingerprint: string;
};
export function ownershipExpectations(claims: Claim[], advances: Advance[]) {
  const map = new Map(claims.map((c) => [c.id, c.seedFingerprint]));
  for (const c of claims) {
    let revision = 0;
    for (const a of advances
      .filter((a) => a.claimId === c.id)
      .sort((a, b) => a.revision - b.revision)) {
      if (a.revision !== ++revision || a.beforeFingerprint !== map.get(c.id))
        throw new Error("Invalid ownership advancement chain.");
      map.set(c.id, a.afterFingerprint);
    }
  }
  return map;
}
