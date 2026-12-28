import { useEffect, useState } from "react";
import { api } from "../lib/api";
import {
  buyItem,
  credits,
  loadShopState,
  SHOP_ITEMS,
  toggleEquip,
  villageLevel,
  type ShopState,
} from "../lib/shop";
import { PanelFrame } from "./PanelFrame";
import type { Notify } from "./Toasts";

/** Village shop: spend Questmaster credits on outfits and village decor. */
export function ShopPanel({ onClose, notify }: { onClose: () => void; notify: Notify }) {
  const [shop, setShop] = useState<ShopState>(() => loadShopState());
  const [balance, setBalance] = useState(() => credits());
  const [pieces, setPieces] = useState<number | null>(null);

  useEffect(() => {
    api
      .get_knowledge_journal()
      .then((journal) => setPieces(journal.totalFound))
      .catch(() => setPieces(0));
  }, []);

  const level = villageLevel(pieces ?? 0);

  const handleBuy = (id: string, name: string) => {
    const result = buyItem(id);
    setShop(result.shop);
    setBalance(result.credits);
    notify(result.ok ? "success" : "error", result.message);
    if (result.ok) {
      // Buying a cosmetic equips it right away for a satisfying moment.
      setShop(toggleEquip(id));
      window.dispatchEvent(new Event("filequest:outfit"));
    }
  };

  return (
    <PanelFrame
      title="Village Shop"
      eyebrow="Spend your quest credits"
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
          <span>
            Village: <span className="font-bold">{level.title}</span>
            {level.nextAt != null ? ` · next level at ${level.nextAt} knowledge pieces` : " · fully grown"}
          </span>
          <span className="font-pixel text-[9px] uppercase text-ink/80">✦ {balance} credits</span>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {SHOP_ITEMS.map((item) => {
          const owned = shop.owned.includes(item.id);
          const equipped = shop.equipped.includes(item.id);
          const affordable = balance >= item.price;
          return (
            <div key={item.id} className="pixel-inset flex items-start gap-3 p-3">
              <span
                className="mt-1 inline-block h-7 w-7 shrink-0 border-2 border-ink shadow-[2px_2px_0_0_#2b1d2a]"
                style={{ background: item.swatch }}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-pixel text-[9px] uppercase leading-relaxed text-ink">
                    {item.name}
                  </span>
                  <span className="kind-badge" style={{ background: "#f2e3c1", color: "#2b1d2a", borderColor: "#2b1d2a" }}>
                    {item.kind}
                  </span>
                </div>
                <p className="mt-1 text-[18px] leading-tight text-ink/75">{item.blurb}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {!owned ? (
                    <button
                      type="button"
                      className="px-btn px-btn-xs px-btn-primary"
                      disabled={!affordable}
                      onClick={() => handleBuy(item.id, item.name)}
                      title={affordable ? undefined : "Earn more credits from the Questmaster"}
                    >
                      Buy · {item.price} ✦
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`px-btn px-btn-xs ${equipped ? "px-btn-primary" : ""}`}
                      onClick={() => {
                        setShop(toggleEquip(item.id));
                        window.dispatchEvent(new Event("filequest:outfit"));
                      }}
                    >
                      {equipped ? "Equipped" : "Equip"}
                    </button>
                  )}
                  {owned && !equipped && (
                    <span className="font-pixel text-[8px] uppercase text-ink/60">Owned</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-[18px] leading-tight text-ink/70">
        Earn credits by completing quests from Wren. Outfits and village decor are stored
        with your village and stay yours.
      </p>
    </PanelFrame>
  );
}
