"use client";

import { Check, Copy, Download, Nfc, QrCode } from "lucide-react";
import QRCode from "qrcode";
import { useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Qr } from "@/components/ui/qr";
import { formatId, nfcUrl, qrUrl } from "@/lib/codes";
import { DashPage, useDashboard } from "./dashboard-shell";

function download(href: string, name: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}

function CopyRow({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-5 flex items-center gap-2 rounded-2xl bg-mist p-2 pl-4">
      <span className="min-w-0 flex-1 truncate font-mono text-sm font-semibold">{value}</span>
      <Button
        size="sm"
        variant="secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          } catch {
            /* clipboard blocked */
          }
        }}
      >
        {copied ? <Check className="size-4" strokeWidth={3} /> : <Copy className="size-4" />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

export function MyQr() {
  const { account } = useDashboard();
  const [copied, setCopied] = useState(false);

  if (!account.qrId) {
    return (
      <DashPage title="My QR" line="Your printed QR and NFC link.">
        <div className="flex flex-col items-center rounded-[2rem] bg-paper px-6 py-16 text-center">
          <span className="grid size-16 place-items-center rounded-full bg-mist">
            <QrCode className="size-7" />
          </span>
          <p className="mt-5 text-xl font-bold">No QR linked yet</p>
          <p className="mt-1.5 max-w-sm text-[0.9375rem] text-slate">Scan the QR you bought and send a request with this email. After the shop approves it, enter the setup code we email you.</p>
          <ButtonLink href="/" variant="secondary" className="mt-7">
            Back to home
          </ButtonLink>
        </div>
      </DashPage>
    );
  }

  const url = qrUrl(account.qrId);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };

  const svg = async () => {
    const s = await QRCode.toString(url, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
    const href = URL.createObjectURL(new Blob([s], { type: "image/svg+xml" }));
    download(href, `${account.qrId}.svg`);
    URL.revokeObjectURL(href);
  };

  const png = async () => download(await QRCode.toDataURL(url, { width: 1200, margin: 2 }), `${account.qrId}.png`);

  return (
    <DashPage title="My QR" line="Printed once. Your page can change anytime.">
      <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr] [&>*]:min-w-0">
        <section className="flex flex-col items-center rounded-[2rem] bg-paper p-8 md:p-10">
          <div className="w-full max-w-[17rem] rounded-[1.75rem] border border-line p-5">
            <Qr value={url} className="w-full" />
          </div>
          <p className="mt-5 font-mono text-base font-bold">{formatId(account.qrId)}</p>
          <p className="mt-1 text-sm text-slate">{account.businessName}</p>
          <div className="mt-7 grid w-full max-w-[17rem] grid-cols-2 gap-2">
            <Button variant="secondary" onClick={png}>
              <Download className="size-4" /> PNG
            </Button>
            <Button variant="secondary" onClick={svg}>
              <Download className="size-4" /> SVG
            </Button>
          </div>
        </section>

        <div className="grid gap-4 [&>*]:min-w-0">
          <section className="rounded-[2rem] bg-paper p-6 md:p-8">
            <p className="text-base font-bold">QR link</p>
            <p className="mt-1 text-sm text-slate">This is what the QR opens.</p>
            <div className="mt-5 flex items-center gap-2 rounded-2xl bg-mist p-2 pl-4">
              <span className="min-w-0 flex-1 truncate font-mono text-sm font-semibold">{url}</span>
              <Button size="sm" onClick={copy}>
                {copied ? <Check className="size-4" strokeWidth={3} /> : <Copy className="size-4" />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </section>
          <section className="rounded-[2rem] bg-paper p-6 md:p-8">
            <span className="grid size-11 place-items-center rounded-full bg-ink text-paper">
              <Nfc className="size-5" />
            </span>
            <p className="mt-5 text-base font-bold">NFC card</p>
            <p className="mt-1 text-sm text-slate">Write this link to the NFC tag and lock it. Taps are counted separately from QR scans.</p>
            <CopyRow value={nfcUrl(account.qrId)} />
          </section>
        </div>
      </div>
    </DashPage>
  );
}
