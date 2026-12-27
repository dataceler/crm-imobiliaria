export type AuthErrorKey =
  | "invalidCredentials"
  | "emailNotConfirmed"
  | "emailInvalid"
  | "userExists"
  | "weakPassword"
  | "samePassword"
  | "sessionExpired"
  | "tooManyAttempts"
  | "signupDisabled"
  | "inviteRequired"
  | "unreachable"
  | "generic";

const BY_CODE: Record<string, AuthErrorKey> = {
  invalid_credentials: "invalidCredentials",
  email_not_confirmed: "emailNotConfirmed",
  email_address_invalid: "emailInvalid",
  user_already_exists: "userExists",
  email_exists: "userExists",
  weak_password: "weakPassword",
  same_password: "samePassword",
  session_expired: "sessionExpired",
  session_not_found: "sessionExpired",
  over_request_rate_limit: "tooManyAttempts",
  over_email_send_rate_limit: "tooManyAttempts",
  signup_disabled: "signupDisabled",
  current_password_invalid: "invalidCredentials",
  current_password_required: "invalidCredentials",
  email_provider_disabled: "signupDisabled",
};

/**
 * O serviço de autenticação responde em inglês técnico. Devolve a chave de
 * `LoginPage.errors` que diz o que aconteceu e o que fazer.
 */
export function authErrorKey(error: {
  code?: string;
  name?: string;
  status?: number;
  message?: string;
}): AuthErrorKey {
  // Recusa da função crm_confere_cadastro (migração 910): já existe dono e não veio convite.
  if (error.message?.includes("signup_requires_invite")) return "inviteRequired";
  if (error.code && BY_CODE[error.code]) return BY_CODE[error.code];
  if (error.status === 429) return "tooManyAttempts";
  // Sem resposta do servidor: o computador da imobiliária está desligado,
  // o sistema ainda está subindo ou a rede caiu.
  if (error.name === "AuthRetryableFetchError") return "unreachable";
  return "generic";
}
