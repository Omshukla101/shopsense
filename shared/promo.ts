import {
  GeneratedPromo,
  PromoLanguage,
  PromoTone,
  ShopSettings,
  TriageItemResult,
} from './types.js';
import { formatCurrency } from './triage.js';

export function buildDeterministicPromo(
  triage: TriageItemResult,
  shop: ShopSettings,
  language: PromoLanguage,
  tone: PromoTone,
  overrideDiscountPct?: number
): GeneratedPromo {
  const { item } = triage;
  const discountPct = Math.min(
    70,
    Math.max(5, overrideDiscountPct ?? (triage.suggestedDiscountPct || 20))
  );

  const rawDeal = item.unitPrice * (1 - discountPct / 100);
  const dealPrice =
    shop.currencySymbol === '₹'
      ? Math.max(1, Math.round(rawDeal))
      : Math.max(0.5, Math.round(rawDeal * 100) / 100);

  const origStr = formatCurrency(item.unitPrice, shop.currencySymbol);
  const dealStr = formatCurrency(dealPrice, shop.currencySymbol);
  const bundleNote = triage.bundleWithItemName
    ? `Combo with ${triage.bundleWithItemName}`
    : undefined;

  if (language === 'hi') {
    const toneLine =
      tone === 'urgent'
        ? `⚡ *तुरंत फ्लैश ऑफर — केवल आज!*`
        : tone === 'vip'
          ? `💛 *हमारे खास नियमित ग्राहकों के लिए विशेष ऑफर*`
          : `🌿 *${shop.neighborhood} के पड़ोसियों के लिए ताज़ा बचत!*`;

    const whatsappMessage = `${toneLine}\n\n*${shop.shopName}* पर आज उपलब्ध:\n🛒 *${item.name}* (${item.quantity} ${item.unit} शेष)\n❌ MRP: ~${origStr}~\n✅ *विशेष दाम: ${dealStr}* (*${discountPct}% की बचत!*)\n${bundleNote ? `🎁 *कॉम्बो ऑफर:* ${triage.bundleWithItemName} के साथ लें\n` : ''}\n⏰ *पिकअप समय:* ${shop.pickupWindow}\n📍 *पता:* ${shop.shopName}, ${shop.neighborhood}\n\nबुक करने के लिए इस संदेश का उत्तर दें!`;

    return {
      itemId: item.id,
      itemName: item.name,
      language,
      tone,
      discountPct,
      originalPrice: item.unitPrice,
      dealPrice,
      bundleNote,
      whatsappMessage,
      signboardHeadline: `${discountPct}% छूट · ${item.name}`,
      signboardSubtext: `आज का दाम ${dealStr} (पहले ${origStr})${bundleNote ? ` · ${triage.bundleWithItemName} के साथ कॉम्बो` : ''}`,
      signboardFooter: `${shop.shopName} · केवल ${item.quantity} ${item.unit} शेष · ${shop.pickupWindow}`,
      aiSource: 'deterministic',
    };
  }

  if (language === 'mr') {
    const toneLine =
      tone === 'urgent'
        ? `⚡ *तात्काळ फ्लॅश सेल — फक्त आजसाठी!*`
        : tone === 'vip'
          ? `💛 *आमच्या नियमित ग्राहकांसाठी खास सवलत*`
          : `🌿 *${shop.neighborhood} मधील शेजाऱ्यांसाठी ताजी बचत ऑफर!*`;

    const whatsappMessage = `${toneLine}\n\n*${shop.shopName}* येथे आज खास ऑफर:\n🛒 *${item.name}* (फक्त ${item.quantity} ${item.unit} शिल्लक)\n❌ मूळ किंमत: ~${origStr}~\n✅ *आजची किंमत: ${dealStr}* (*${discountPct}% सूट!*)\n${bundleNote ? `🎁 *कॉम्बो ऑफर:* ${triage.bundleWithItemName} सोबत घ्या\n` : ''}\n⏰ *पिकअप वेळ:* ${shop.pickupWindow}\n📍 *ठिकाण:* ${shop.shopName}, ${shop.neighborhood}\n\nतुमचा स्टॉक राखून ठेवण्यासाठी लगेच रिप्लाय करा!`;

    return {
      itemId: item.id,
      itemName: item.name,
      language,
      tone,
      discountPct,
      originalPrice: item.unitPrice,
      dealPrice,
      bundleNote,
      whatsappMessage,
      signboardHeadline: `${discountPct}% सूट · ${item.name}`,
      signboardSubtext: `आजची किंमत ${dealStr} (आधी ${origStr})${bundleNote ? ` · ${triage.bundleWithItemName} सोबत कॉम्बो` : ''}`,
      signboardFooter: `${shop.shopName} · फक्त ${item.quantity} ${item.unit} शिल्लक · ${shop.pickupWindow}`,
      aiSource: 'deterministic',
    };
  }

  // English
  const headerByTone: Record<PromoTone, string> = {
    neighborly: `🌿 *Neighborhood Fresh Deal at ${shop.shopName}*`,
    urgent: `⚡ *URGENT TODAY-ONLY CLEARANCE — ${discountPct}% OFF!*`,
    vip: `💛 *Regulars Early Access — ${shop.shopName}*`,
  };

  const whatsappMessage = `${headerByTone[tone]}\n\nHi ${shop.neighborhood} neighbors! Today we have *${item.quantity} ${item.unit}* of *${item.name}* on special:\n\n❌ Was: ~${origStr}~\n✅ *Now: ${dealStr}* (*Save ${discountPct}%*)\n${bundleNote ? `🎁 *Smart Combo:* Pair with *${triage.bundleWithItemName}*!\n` : ''}\n⏰ *Pickup:* ${shop.pickupWindow}\n📍 *Shop:* ${shop.shopName}, ${shop.neighborhood}\n\nReply with quantity to hold yours at the counter!`;

  return {
    itemId: item.id,
    itemName: item.name,
    language,
    tone,
    discountPct,
    originalPrice: item.unitPrice,
    dealPrice,
    bundleNote,
    whatsappMessage,
    signboardHeadline: `${discountPct}% OFF · ${item.name}`,
    signboardSubtext: `Today ${dealStr} (Reg. ${origStr})${bundleNote ? ` · Bundle with ${triage.bundleWithItemName}` : ''}`,
    signboardFooter: `${shop.shopName} · ${item.quantity} ${item.unit} left · ${shop.pickupWindow}`,
    aiSource: 'deterministic',
  };
}
