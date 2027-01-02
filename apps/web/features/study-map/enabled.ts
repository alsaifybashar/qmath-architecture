/** Read on the server for each environment (README §4.5). Off in production until the DPO has signed (ADR-0070 point 8). */
export const studyMapOn = () => process.env['GAMIFICATION_STUDY_MAP'] === 'on';
