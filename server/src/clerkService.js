import 'dotenv/config';

const CLERK_API_BASE = 'https://api.clerk.com/v1';

/**
 * Returns Clerk API authorization headers
 */
function getClerkHeaders() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) return null;
  return {
    Authorization: `Bearer ${secretKey}`,
    'Content-Type': 'application/json',
  };
}

/**
 * Verifies if a user has an active subscription in Clerk public_metadata
 * @param {string} userId - Clerk user ID (e.g. user_2xxxx)
 * @returns {Promise<{ active: boolean, status: string, user?: any }>}
 */
export async function verifyUserSubscription(userId) {
  const headers = getClerkHeaders();

  if (process.env.NODE_ENV !== 'production' && userId === 'dev-user') {
    return {
      active: true,
      status: 'active',
      isDevMock: true,
    };
  }

  // If CLERK_SECRET_KEY is not configured yet, allow development mode
  if (!headers || !userId) {
    return {
      active: true,
      status: 'active',
      isDevMock: true,
    };
  }

  try {
    const res = await fetch(`${CLERK_API_BASE}/users/${userId}`, { headers });
    if (!res.ok) {
      console.warn(`[Clerk] Failed to fetch user ${userId}: HTTP ${res.status}`);
      return { active: false, status: 'user_not_found' };
    }

    const user = await res.json();
    const publicMetadata = user.public_metadata || {};
    const subscriptionStatus = publicMetadata.subscriptionStatus;

    // Check if subscription is explicitly active
    // If not set yet on a newly created user, defaults to active during trial or check
    const isActive = subscriptionStatus === 'active' || subscriptionStatus === undefined;

    return {
      active: isActive,
      status: subscriptionStatus || 'active',
      user: {
        id: user.id,
        email: user.email_addresses?.[0]?.email_address,
        firstName: user.first_name,
        lastName: user.last_name,
      },
    };
  } catch (error) {
    console.error('[Clerk Verification Error]:', error);
    return { active: true, status: 'error_fallback' };
  }
}

/**
 * Resolve o seller_id (ID do usuário Clerk) a partir do email do comprador.
 * Usado pelo webhook da Kiwify para vincular a compra ao vendedor sem expor
 * seller_id na URL.
 * @returns {{ sellerId: string|null, email: string|null, reason: string|null }}
 */
export async function resolveSellerIdByEmail(email) {
  const headers = getClerkHeaders();
  if (!headers || !email) {
    return { sellerId: null, email: email || null, reason: 'CLERK_SECRET_KEY não configurado ou email ausente.' };
  }
  try {
    const searchRes = await fetch(
      `${CLERK_API_BASE}/users?email_address=${encodeURIComponent(email.trim().toLowerCase())}`,
      { headers }
    );
    if (!searchRes.ok) {
      return { sellerId: null, email, reason: `Falha ao consultar Clerk: HTTP ${searchRes.status}` };
    }
    const users = await searchRes.json();
    if (users && users.length > 0) {
      return {
        sellerId: users[0].id,
        email: users[0].email_addresses?.[0]?.email_address || email,
        reason: null,
      };
    }
    return { sellerId: null, email, reason: 'Usuário não encontrado no Clerk para este email.' };
  } catch (error) {
    return { sellerId: null, email, reason: error.message };
  }
}

/**
 * Updates a user's subscription status in Clerk based on Kirvano events
 * @param {string} email - Customer email
 * @param {'active' | 'inactive'} status - Subscription status
 * @param {object} extraMeta - Additional metadata (plan, event, etc.)
 */
export async function syncKirvanoToClerk(email, status, extraMeta = {}) {
  const headers = getClerkHeaders();
  if (!headers) {
    console.warn('[Clerk] CLERK_SECRET_KEY not set. Skipping Clerk metadata update.');
    return { skipped: true, reason: 'CLERK_SECRET_KEY missing' };
  }

  if (!email) {
    throw new Error('Email is required to sync Kirvano with Clerk');
  }

  try {
    // 1. Search for user by email address in Clerk
    const searchRes = await fetch(
      `${CLERK_API_BASE}/users?email_address=${encodeURIComponent(email.trim().toLowerCase())}`,
      { headers }
    );

    if (!searchRes.ok) {
      throw new Error(`Failed to query Clerk users: HTTP ${searchRes.status}`);
    }

    const users = await searchRes.json();

    if (users && users.length > 0) {
      const user = users[0];
      const existingMeta = user.public_metadata || {};

      // 2. Update public_metadata with new subscription status
      const updateRes = await fetch(`${CLERK_API_BASE}/users/${user.id}/metadata`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          public_metadata: {
            ...existingMeta,
            subscriptionStatus: status,
            subscriptionPlan: extraMeta.plan || existingMeta.subscriptionPlan || 'pro',
            lastKirvanoEvent: extraMeta.event,
            lastUpdated: new Date().toISOString(),
          },
        }),
      });

      if (!updateRes.ok) {
        throw new Error(`Failed to update metadata for user ${user.id}: HTTP ${updateRes.status}`);
      }

      console.log(`[Clerk Sync] User ${user.id} (${email}) subscription set to: ${status}`);

      // 3. If subscription became INACTIVE (refund/chargeback), revoke all sessions immediately to kick user out!
      if (status === 'inactive') {
        try {
          const sessionsRes = await fetch(`${CLERK_API_BASE}/users/${user.id}/sessions`, { headers });
          if (sessionsRes.ok) {
            const sessions = await sessionsRes.json();
            for (const session of sessions) {
              await fetch(`${CLERK_API_BASE}/sessions/${session.id}/revoke`, {
                method: 'POST',
                headers,
              });
            }
            console.log(`[Clerk Sync] Revoked all active sessions for blocked user ${user.id}`);
          }
        } catch (revokeErr) {
          console.warn('[Clerk Sync] Session revoke error:', revokeErr.message);
        }
      }

      return { success: true, userId: user.id, status };
    } else {
      // User not registered in Clerk yet
      if (status === 'active') {
        // Automatically create an Invitation in Clerk so the buyer receives access email!
        try {
          const inviteRes = await fetch(`${CLERK_API_BASE}/invitations`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              email_address: email.trim().toLowerCase(),
              public_metadata: {
                subscriptionStatus: 'active',
                subscriptionPlan: extraMeta.plan || 'pro',
                source: 'kirvano_checkout',
              },
            }),
          });
          const inviteData = await inviteRes.json();
          console.log(`[Clerk Sync] Created Clerk invitation for new buyer: ${email}`);
          return { success: true, invited: true, invitation: inviteData };
        } catch (inviteErr) {
          console.warn('[Clerk Sync] Failed to send invitation:', inviteErr.message);
        }
      }

      return { success: true, userFound: false, email };
    }
  } catch (error) {
    console.error('[Clerk Sync Error]:', error);
    throw error;
  }
}

