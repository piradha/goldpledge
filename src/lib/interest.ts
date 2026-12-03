import { Pledge, Payment, InterestTier, Scheme } from './types';

export interface InterestBreakdownItem {
  monthIndex: number;
  rate: number;
  principal: number;
  interestAccrued: number;
}

/**
 * Helper to calculate calendar months passed.
 * Any extra days beyond completed calendar months round UP to enter the next month.
 * E.g.,
 *   Aug 14 to Sep 14 = 1 month
 *   Aug 14 to Sep 15 = 2 months (enters 2nd month)
 */
function calculateCalendarMonthsPassed(startDate: Date, evaluationDate: Date): number {
  const start = new Date(startDate);
  start.setHours(0, 0, 0, 0);

  const evalDate = new Date(evaluationDate);
  evalDate.setHours(0, 0, 0, 0);

  if (evalDate.getTime() <= start.getTime()) return 0;

  let fullMonths = (evalDate.getFullYear() - start.getFullYear()) * 12 + (evalDate.getMonth() - start.getMonth());

  if (evalDate.getDate() < start.getDate()) {
    fullMonths -= 1;
  }

  const completedBoundaryDate = addCalendarMonths(start, Math.max(0, fullMonths));

  if (evalDate > completedBoundaryDate) {
    return fullMonths + 1;
  }

  return Math.max(1, fullMonths);
}

/**
 * Helper to add calendar months to a date, handling varying month lengths safely.
 */
function addCalendarMonths(date: Date, months: number): Date {
  const newDate = new Date(date);
  const targetDay = date.getDate();
  newDate.setDate(1);
  newDate.setMonth(newDate.getMonth() + months);

  const targetMonth = newDate.getMonth();
  newDate.setDate(targetDay);

  if (newDate.getMonth() !== targetMonth) {
    newDate.setDate(0);
  }
  newDate.setHours(0, 0, 0, 0);
  return newDate;
}

export function getApplicableInterestRate(
  pledge: Pledge,
  scheme: Scheme | undefined,
  currentMonth: number
): number {
  if (currentMonth <= (pledge.loanDuration ?? 0)) {
    return pledge.interestRate;
  }

  const tiers = [...(scheme?.interestTiers ?? [])].sort((a, b) => a.duration - b.duration);

  if (tiers.length === 0) {
    return pledge.overdueInterestRate ?? pledge.interestRate;
  }

  for (const tier of tiers) {
    if (currentMonth <= tier.duration) {
      return tier.rate;
    }
  }
  return tiers[tiers.length - 1].rate;
}

/**
 * Calculates simple interest due on a pledge, accounting for partial payments and previously paid interest.
 */
export function calculateInterest(
  pledge: Pledge,
  scheme: Scheme | null | undefined,
  evaluationDate: Date = new Date(),
  payments: Payment[] = []
): { interestDue: number; monthsPassed: number; breakdown: InterestBreakdownItem[]; rate: number } {
  const hasSettlement = (payments || []).some(p => p.paymentType === 'Settlement');
  if (!pledge.createdAt || pledge.status === 'CLOSED' || hasSettlement) {
    return { interestDue: 0, monthsPassed: 0, breakdown: [], rate: 0 };
  }

  const startDate = new Date(pledge.createdAt);
  startDate.setHours(0, 0, 0, 0);

  const evaluation = new Date(evaluationDate);
  evaluation.setHours(0, 0, 0, 0);

  const totalMonthsPassed = calculateCalendarMonthsPassed(startDate, evaluation);
  const isAdvanceInterest = scheme?.advanceInterest ?? pledge.advanceInterest ?? true;

  // Calculate current outstanding principal
  const outstandingPrincipal = Math.max(0, (Number(pledge.loanAmount) || 0) - (Number(pledge.paidAmount) || 0));

  // Get current applicable rate
  const currentRate = getApplicableInterestRate(pledge, scheme || undefined, Math.max(1, totalMonthsPassed));

  // Determine total interest paid so far
  const totalInterestPaid = Math.max(
    Number(pledge.interestPaid) || 0,
    payments.filter(p => p.paymentType === 'Interest').reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
  );

  // Calculate how many months of interest have been paid
  const interestPayments = payments
    .filter(p => p.paymentType === 'Interest')
    .sort((a, b) => new Date(a.paymentDate).getTime() - new Date(b.paymentDate).getTime());

  let monthsPaid = 0;
  if (interestPayments.length > 0) {
    for (const p of interestPayments) {
      // Find principal active before this payment
      const partialsBefore = payments.filter(
        pt => pt.paymentType === 'Partial' && new Date(pt.paymentDate).getTime() < new Date(p.paymentDate).getTime()
      );
      const principalPaidBefore = partialsBefore.reduce((sum, pt) => sum + (Number(pt.amount) || 0), 0);
      const principalAtPayment = Math.max(0, (Number(pledge.loanAmount) || 0) - principalPaidBefore);
      const rateAtPayment = getApplicableInterestRate(pledge, scheme || undefined, Math.max(1, monthsPaid + 1));
      const oneMonthInt = principalAtPayment * (rateAtPayment / 100);

      if (oneMonthInt > 0) {
        monthsPaid += Math.max(1, Math.round(Number(p.amount) / oneMonthInt));
      }
    }
  } else if (totalInterestPaid > 0) {
    const basePrincipal = outstandingPrincipal > 0 ? outstandingPrincipal : (Number(pledge.loanAmount) || 0);
    const oneMonthInt = basePrincipal * (currentRate / 100);
    if (oneMonthInt > 0) {
      monthsPaid = Math.max(1, Math.round(totalInterestPaid / oneMonthInt));
    }
  }

  // First unpaid billable month:
  // If Month 1 was advance interest, Month 1 was paid at inception.
  // Billable paid months start from Month 2, so the first unpaid month is:
  const startMonthIndex = (isAdvanceInterest ? 1 : 0) + monthsPaid + 1;

  const breakdown: InterestBreakdownItem[] = [];
  let unpaidInterestAccrued = 0;

  if (startMonthIndex <= totalMonthsPassed) {
    for (let m = startMonthIndex; m <= totalMonthsPassed; m++) {
      // Apply the current month's interest rate to all outstanding unpaid months
      const monthRate = currentRate;
      const monthlyInterest = parseFloat((outstandingPrincipal * (monthRate / 100)).toFixed(2));

      unpaidInterestAccrued += monthlyInterest;

      breakdown.push({
        monthIndex: m,
        rate: monthRate,
        principal: outstandingPrincipal,
        interestAccrued: monthlyInterest
      });
    }
  }

  // Total interest includes the interest that was already paid plus whatever is currently unpaid.
  // When callers do `gross - interestPaid`, they get exactly `unpaidInterestAccrued`!
  const totalInterest = parseFloat((totalInterestPaid + unpaidInterestAccrued).toFixed(2));

  return {
    interestDue: Math.max(0, totalInterest),
    monthsPassed: totalMonthsPassed,
    breakdown,
    rate: currentRate
  };
}