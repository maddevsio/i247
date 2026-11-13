/** An expected domain refusal; infrastructure and programming errors remain diagnostic. */
export class VerbRefusal extends Error {}

/** Reserve admission refusals have a fixed public CLI diagnostic. */
export class GithubReserve extends VerbRefusal {}
