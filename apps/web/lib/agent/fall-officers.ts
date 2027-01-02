/** The Fall 2026 officers, for replays of that semester. The officers table only knows who's an officer now. */
const FALL_2026 = `- Zach Norton (president): conceptual teachings, event operations
- Jonathan (copresident): outreach, speakers, running the projects, news session, ideas
- Owen: slides, email, secretary, equipment and compute logistics
- Adam (treasurer): finances. Sammy also helps Adam
- Edgar: content creation, camera person, Instagram, flyers
- Talha (member liaison): project testing and feedback, bridging the gap between officers and members
- Peter (researcher)`;

/** The Spring 2027 officers start the day after. */
const FALL_2026_ENDS = "2026-12-11";

/** Who the officers were on a day (YYYY-MM-DD) in the past, or null if it's the ones in the app. */
export const pastOfficers = (day: string) => (day <= FALL_2026_ENDS ? FALL_2026 : null);
