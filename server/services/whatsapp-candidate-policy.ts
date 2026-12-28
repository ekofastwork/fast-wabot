type CandidateInspection = {
  configured: boolean
  tokenValid: boolean | null
  tokenAppMatches: boolean | null
  managementPermission: boolean | null
  messagingPermission: boolean | null
  phoneAccessible: boolean | null
  phoneLinked: boolean | null
}

export function canRegisterCandidate(status: CandidateInspection): boolean {
  return status.configured && status.tokenValid === true && status.tokenAppMatches === true
    && status.managementPermission === true && status.messagingPermission === true
    && status.phoneAccessible === true && status.phoneLinked === true
}
