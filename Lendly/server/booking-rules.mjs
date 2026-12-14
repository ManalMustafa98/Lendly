/** Allowed booking status transitions. Anything else is rejected. */
export const transitions = {
  requested: ['accepted', 'declined', 'expired', 'cancelled'],
  accepted: ['payment_pending', 'confirmed', 'expired', 'cancelled'],
  payment_pending: ['confirmed', 'accepted'],
  confirmed: ['active', 'cancelled'],
  active: ['returned', 'in_dispute'],
  returned: ['completed', 'in_dispute'],
  in_dispute: ['completed'],
  completed: [], declined: [], expired: [], cancelled: []
};

export const canTransition = (from, to) => transitions[from]?.includes(to) ?? false;
