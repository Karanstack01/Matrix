import { NextResponse } from "next/server";
import { withApiHandler } from "@matrix/api/handlers";
import { revokeSessionCookie, SESSION_COOKIE_NAME } from "@matrix/auth/session";

export const POST = withApiHandler(async (req) => {
  const cookieVal = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  await revokeSessionCookie(cookieVal);

  const res = NextResponse.json({ loggedOut: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
});
