/**
 * mySCS / Blackbaud endpoint map.
 *
 * Two different surfaces exist, and confusing them is the most common
 * mistake when integrating with Blackbaud:
 *
 * 1. THE PARENT WEB PORTAL (what this app logs into by default).
 *    A parent signs in at their school's portal with their own email and
 *    password (Blackbaud ID) through a headless browser
 *    (`browser-login.ts`); the client then reads the same JSON endpoints
 *    the parent web app calls. No school-issued key is needed.
 *
 * 2. THE BLACKBAUD ON API (optional, school-issued credentials only).
 *    Documented at https://docs.blackbaud.com/on-api-docs — base URL
 *    `https://{school}.myschoolapp.com/api`, with
 *    `POST /authentication/login` taking a school-issued API key/secret
 *    (NOT a parent's email/password). A parent cannot create these
 *    credentials; the school's Blackbaud administrator issues them, and the
 *    school must have the SDK installed. Enable with MYSCS_USE_ON_API=true
 *    plus MYSCS_ON_API_KEY / MYSCS_ON_API_SECRET.
 */
export interface EndpointMap {
  /** Base portal URL, e.g. https://southsidechristian.myschoolapp.com */
  portalBase: string;
  /** Base ON API URL, e.g. https://southsidechristian.myschoolapp.com/api */
  onApiBase: string;
  /** Parent sign-in landing page. CONFIRMED. */
  parentPortal: string;
  /** ON API login (school key/secret). CONFIRMED in Blackbaud docs. */
  onApiLogin: string;
  /** ON API logout. CONFIRMED in Blackbaud docs. */
  onApiLogout: string;
  /** ON API assignment grades. CONFIRMED in Blackbaud docs. */
  onApiAssignmentGrades: string;
}

export function buildEndpoints(schoolSubdomain: string): EndpointMap {
  const subdomain = schoolSubdomain.trim().toLowerCase();
  if (!subdomain) {
    throw new Error(
      "MYSCS_SCHOOL_SUBDOMAIN is not set. Set it to your school's mySchoolApp subdomain.",
    );
  }
  const portalBase = `https://${subdomain}.myschoolapp.com`;
  return {
    portalBase,
    onApiBase: `${portalBase}/api`,
    parentPortal: `${portalBase}/app/parent?svcid=edu`,
    onApiLogin: `${portalBase}/api/authentication/login`,
    onApiLogout: `${portalBase}/api/authentication/logout`,
    onApiAssignmentGrades: `${portalBase}/api/academics/AssignmentGrade`,
  };
}
