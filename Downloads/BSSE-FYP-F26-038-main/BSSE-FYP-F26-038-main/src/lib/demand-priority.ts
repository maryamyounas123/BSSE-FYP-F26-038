export function calculatePriorityScore(businessValue: string, urgency: string): number {
  const valueScore = businessValue.startsWith('High — revenue')
    ? 60
    : businessValue.startsWith('High — cost')
      ? 55
      : businessValue.startsWith('Medium')
        ? 35
        : 15
  const urgencyScore = urgency.includes('2 weeks')
    ? 40
    : urgency.includes('4 weeks')
      ? 30
      : urgency.includes('8 weeks')
        ? 20
        : 10
  return valueScore + urgencyScore
}
