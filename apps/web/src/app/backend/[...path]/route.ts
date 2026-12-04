import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

async function proxyRequest(
  req: NextRequest,
  context: { params: { path: string[] } }
): Promise<NextResponse> {
  const apiBase =
    process.env.API_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://127.0.0.1:4000';

  const joinedPath = (context.params.path || []).join('/');
  const search = req.nextUrl.search || '';
  const targetUrl = `${apiBase.replace(/\/$/, '')}/${joinedPath}${search}`;

  const forwardHeaders = new Headers();
  const passThroughHeaders = [
    'authorization',
    'content-type',
    'idempotency-key',
    'x-request-id',
    'x-capture-key',
    'x-clientsphere-signature',
    'x-clientsphere-timestamp',
  ];
  for (const h of passThroughHeaders) {
    const val = req.headers.get(h);
    if (val) forwardHeaders.set(h, val);
  }

  const hasBody = !['GET', 'HEAD'].includes(req.method);
  const body = hasBody ? await req.text() : undefined;

  try {
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers: forwardHeaders,
      body,
      cache: 'no-store',
    });

    const respText = await upstream.text();
    const contentType = upstream.headers.get('content-type') || 'application/json';
    return new NextResponse(respText, {
      status: upstream.status,
      headers: {
        'content-type': contentType,
        ...(upstream.headers.get('x-request-id')
          ? { 'x-request-id': upstream.headers.get('x-request-id')! }
          : {}),
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: {
          code: 'API_UPSTREAM_UNAVAILABLE',
          message: 'ClientSphere core API service is currently unreachable.',
          requestId: req.headers.get('x-request-id') || 'proxy',
        },
      },
      { status: 502 }
    );
  }
}

export async function GET(req: NextRequest, ctx: { params: { path: string[] } }) {
  return proxyRequest(req, ctx);
}
export async function POST(req: NextRequest, ctx: { params: { path: string[] } }) {
  return proxyRequest(req, ctx);
}
export async function PATCH(req: NextRequest, ctx: { params: { path: string[] } }) {
  return proxyRequest(req, ctx);
}
export async function PUT(req: NextRequest, ctx: { params: { path: string[] } }) {
  return proxyRequest(req, ctx);
}
export async function DELETE(req: NextRequest, ctx: { params: { path: string[] } }) {
  return proxyRequest(req, ctx);
}
