




/**
 * A node: its rows and nothing else. Nodes carry no data; numbers, strings and everything else are graph structure.
 * The empty node (no rows) is the base. The order rows are listed in means nothing: any order a node has is what the
 * patterns on its rows' lefts define.
 */
export type FosNodeContent = {
  children: FosPathElem[];
}

/** A row: [left node cid, right node cid], used in memory and in serialization. */
export type FosPathElem = [string, string]

/** Serialized form of the in-memory Map<CID, FosNodeContent>. */
export type FosNodesData = { [cid: string]: FosNodeContent }

export type FosContextData = {
  nodes: FosNodesData,
  rootNodeId: string,
}


export type SubscriptionInfo = {
  subscriptionStatus: string,
  apiCallsAvailable: number,
  apiCallsUsed: number,
  apiCallsTotal: number,
  connectedAccountCreated: boolean,
  connectedAccountLinked: boolean,
  connectedAccountEnabled: boolean,
  // subscription_session?: string,
}



export type InfoState = {
  profile?: UserProfile
  subscription?: SubscriptionInfo
  emailConfirmed: boolean,
  cookies: {
    acceptRequiredCookies: boolean
    acceptSharingWithThirdParties: boolean
  }
  approved?: boolean
  role?: string
  /** True when using local-only mode (desktop app without login) */
  offlineMode?: boolean
}


export type UserProfile = {
  displayName: string,

}


export type LoginResult = {
  access_token: string,
  type: string,
} & InfoState
