/** An expected domain refusal; infrastructure and programming errors remain diagnostic. */
export class VerbRefusal extends Error {}

/** A selected candidate has not met its current task admission conditions. */
export class TaskAdmissionBlocked extends VerbRefusal {}

/** Reserve admission refusals have a fixed public CLI diagnostic. */
export class GithubReserve extends VerbRefusal {}

/** Pre-effect contention that the process entry can reobserve after releasing locks. */
export class AdmissionBusy extends VerbRefusal {}
