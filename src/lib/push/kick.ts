/**
 * Après une action du gestionnaire qui crée des notifications (attribution, redistribution, juz),
 * demande tout de suite l'envoi sur les téléphones. Sans attente ni erreur visible :
 * la base refait l'envoi toutes les 5 minutes si cet appel échoue.
 */
export function kickPushDispatch(ziyaraId: string | null | undefined) {
  if (!ziyaraId) return;
  void fetch('/api/push/dispatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ziyaraId }),
  }).catch(() => {});
}
