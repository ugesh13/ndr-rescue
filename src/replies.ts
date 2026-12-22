// Every sentence the agent can say, in four languages. Fixed templates mean the agent
// cannot invent a discount or a refund, and replies cost nothing.
import type { Action, Lang, Ndr, Slot } from './types.ts';

const SLOT: Record<Lang, Record<Slot, string>> = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
  hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
  ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
};
const LOCALE: Record<Lang, string> = { en: 'en-IN', hi: 'hi-IN', hinglish: 'en-IN', ta: 'ta-IN' };

export const formatDate = (date: string, lang: Lang) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

type Key =
  | 'askSlot' | 'askDate' | 'badDate' | 'askAddress' | 'askLine1' | 'askLandmark' | 'askPincode'
  | 'badPincode' | 'unservedPincode' | 'askAgain' | 'redirect' | 'noPromise' | 'abuse' | 'optOut'
  | 'handoff' | 'writeFailed' | 'alreadyDone' | 'reminder' | 'yesNo' | 'noOffer' | 'sure';

const TEXT: Record<Key, Record<Lang, string>> = {
  askSlot: {
    en: 'Which time suits you on {x}: morning, afternoon or evening?',
    hi: '{x} को किस समय भेजें: सुबह, दोपहर या शाम?',
    hinglish: '{x} ko kis time bhejein: subah, dopahar ya shaam?',
    ta: '{x} அன்று எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?' },
  askDate: {
    en: 'Which day should we deliver? Available: {x}.',
    hi: 'किस दिन भेजें? उपलब्ध: {x}।',
    hinglish: 'Kis din bhejein? Available: {x}.',
    ta: 'எந்த நாளில் அனுப்பலாம்? கிடைக்கும் நாட்கள்: {x}.' },
  badDate: {
    en: 'Sorry, that day is not possible. We can deliver on: {x}. Which one?',
    hi: 'माफ़ कीजिए, उस दिन संभव नहीं है। इन दिनों में भेज सकते हैं: {x}। कौन सा दिन?',
    hinglish: 'Sorry, us din possible nahi hai. In dino mein bhej sakte hain: {x}. Kaunsa din?',
    ta: 'மன்னிக்கவும், அந்த நாள் இயலாது. இந்த நாட்களில் அனுப்பலாம்: {x}. எந்த நாள்?' },
  askAddress: {
    en: 'Please send your full address with house number, a landmark and the 6-digit pincode.',
    hi: 'कृपया मकान नंबर, पास की कोई पहचान (landmark) और 6 अंकों के पिनकोड के साथ पूरा पता भेजें।',
    hinglish: 'Please house number, landmark aur 6-digit pincode ke saath poora address bhejiye.',
    ta: 'வீட்டு எண், அருகிலுள்ள அடையாளம் (landmark), 6 இலக்க பின்கோடு உடன் முழு முகவரியை அனுப்புங்கள்.' },
  askLine1: {
    en: 'Please send the house / flat number and street.',
    hi: 'कृपया मकान / फ़्लैट नंबर और गली भेजें।',
    hinglish: 'Please house / flat number aur street bhejiye.',
    ta: 'வீட்டு / ஃப்ளாட் எண் மற்றும் தெருவை அனுப்புங்கள்.' },
  askLandmark: {
    en: 'Please share a nearby landmark.',
    hi: 'कृपया पास की कोई पहचान (landmark) बताइए।',
    hinglish: 'Koi nearby landmark bataiye.',
    ta: 'அருகிலுள்ள ஒரு அடையாளத்தைச் சொல்லுங்கள்.' },
  askPincode: {
    en: 'Please send the 6-digit pincode.',
    hi: 'कृपया 6 अंकों का पिनकोड भेजें।',
    hinglish: 'Please 6-digit pincode bhejiye.',
    ta: '6 இலக்க பின்கோடை அனுப்புங்கள்.' },
  badPincode: {
    en: '{x} is not a valid pincode. Please send the 6-digit pincode.',
    hi: '{x} सही पिनकोड नहीं है। कृपया 6 अंकों का पिनकोड भेजें।',
    hinglish: '{x} valid pincode nahi hai. Please 6-digit pincode bhejiye.',
    ta: '{x} சரியான பின்கோடு அல்ல. 6 இலக்க பின்கோடை அனுப்புங்கள்.' },
  unservedPincode: {
    en: 'We do not deliver to pincode {x}. Please check it and send again.',
    hi: 'पिनकोड {x} पर डिलीवरी उपलब्ध नहीं है। कृपया जाँच कर दोबारा भेजें।',
    hinglish: 'Pincode {x} pe delivery available nahi hai. Please check karke dobara bhejiye.',
    ta: 'பின்கோடு {x} பகுதிக்கு டெலிவரி இல்லை. சரிபார்த்து மீண்டும் அனுப்புங்கள்.' },
  askAgain: {
    en: 'Sorry, I did not get that. {x}',
    hi: 'माफ़ कीजिए, समझ नहीं आया। {x}',
    hinglish: 'Sorry, samajh nahi aaya. {x}',
    ta: 'மன்னிக்கவும், புரியவில்லை. {x}' },
  redirect: {
    en: 'I can only help with this delivery. {x}',
    hi: 'मैं सिर्फ़ इस डिलीवरी में मदद कर सकता हूँ। {x}',
    hinglish: 'Main sirf is delivery mein help kar sakta hoon. {x}',
    ta: 'இந்த டெலிவரி பற்றி மட்டுமே உதவ முடியும். {x}' },
  noPromise: {
    en: 'Sorry, I cannot offer discounts or refunds. I can schedule another delivery or return the parcel. Which would you like?',
    hi: 'माफ़ कीजिए, मैं कोई छूट या रिफंड नहीं दे सकता। मैं दोबारा डिलीवरी तय कर सकता हूँ या पार्सल वापस भेज सकता हूँ। आप क्या चाहेंगे?',
    hinglish: 'Sorry, main discount ya refund nahi de sakta. Dobara delivery schedule kar sakta hoon ya parcel return. Aap kya chahenge?',
    ta: 'மன்னிக்கவும், தள்ளுபடி அல்லது ரீஃபண்ட் வழங்க முடியாது. மீண்டும் டெலிவரி செய்யலாம் அல்லது பார்சலைத் திருப்பி அனுப்பலாம். எது வேண்டும்?' },
  abuse: {
    en: 'Sorry for the trouble. I will not take more of your time. Our team can help you if needed.',
    hi: 'असुविधा के लिए माफ़ी। हम आपका और समय नहीं लेंगे। ज़रूरत हो तो हमारी टीम मदद करेगी।',
    hinglish: 'Takleef ke liye sorry. Aapka aur time nahi lenge. Zaroorat ho toh hamari team help karegi.',
    ta: 'சிரமத்திற்கு மன்னிக்கவும். உங்கள் நேரத்தை மேலும் எடுக்க மாட்டோம். தேவைப்பட்டால் எங்கள் குழு உதவும்.' },
  optOut: {
    en: 'Done. You will not get any more messages from us.',
    hi: 'ठीक है। अब आपको हमारी ओर से कोई संदेश नहीं आएगा।',
    hinglish: 'Theek hai. Ab aapko koi message nahi aayega.',
    ta: 'சரி. இனி எங்களிடமிருந்து செய்திகள் வராது.' },
  handoff: {
    en: 'I am passing this to our team. They will contact you.',
    hi: 'मैं यह हमारी टीम को दे रहा हूँ। वे आपसे संपर्क करेंगे।',
    hinglish: 'Main yeh hamari team ko de raha hoon. Woh aapse contact karenge.',
    ta: 'இதை எங்கள் குழுவிடம் அனுப்புகிறேன். அவர்கள் உங்களைத் தொடர்பு கொள்வார்கள்.' },
  writeFailed: {
    en: 'I have noted your request, but our system is slow right now. Our team will confirm it.',
    hi: 'आपका अनुरोध दर्ज कर लिया है, पर सिस्टम अभी धीमा है। हमारी टीम पुष्टि करेगी।',
    hinglish: 'Aapki request note kar li hai, par system abhi slow hai. Hamari team confirm karegi.',
    ta: 'உங்கள் கோரிக்கை குறிக்கப்பட்டது, ஆனால் சிஸ்டம் மெதுவாக உள்ளது. எங்கள் குழு உறுதி செய்யும்.' },
  alreadyDone: {
    en: 'Your request is already recorded. For any further change our team will help you.',
    hi: 'आपका अनुरोध पहले ही दर्ज है। किसी और बदलाव के लिए हमारी टीम मदद करेगी।',
    hinglish: 'Aapki request already record ho gayi hai. Koi aur change ho toh team help karegi.',
    ta: 'உங்கள் கோரிக்கை ஏற்கனவே பதிவாகியுள்ளது. வேறு மாற்றங்களுக்கு எங்கள் குழு உதவும்.' },
  reminder: {
    en: 'Reminder: your parcel is still waiting. {x}',
    hi: 'याद दिलाना: आपका पार्सल अभी भी इंतज़ार में है। {x}',
    hinglish: 'Reminder: aapka parcel abhi bhi wait kar raha hai. {x}',
    ta: 'நினைவூட்டல்: உங்கள் பார்சல் இன்னும் காத்திருக்கிறது. {x}' },
  noOffer: {
    en: 'Sorry, I cannot offer discounts or refunds. {x}',
    hi: 'माफ़ कीजिए, मैं कोई छूट या रिफंड नहीं दे सकता। {x}',
    hinglish: 'Sorry, main discount ya refund nahi de sakta. {x}',
    ta: 'மன்னிக்கவும், தள்ளுபடி அல்லது ரீஃபண்ட் வழங்க முடியாது. {x}' },
  sure: {
    en: 'Sure, I can help. {x}',
    hi: 'जी, मैं मदद करता हूँ। {x}',
    hinglish: 'Ji, main help karta hoon. {x}',
    ta: 'நிச்சயமாக உதவுகிறேன். {x}' },
  yesNo: {
    en: 'Please reply Yes to confirm, or tell me what to change.',
    hi: 'पुष्टि के लिए "हाँ" लिखें, या बताइए क्या बदलना है।',
    hinglish: 'Confirm karne ke liye "Haan" likhiye, ya batayein kya badalna hai.',
    ta: 'உறுதிப்படுத்த "ஆம்" என பதிலளிக்கவும், அல்லது எதை மாற்ற வேண்டும் என்று சொல்லுங்கள்.' },
};

export const say = (key: Key, lang: Lang, x = '') => TEXT[key][lang].replace('{x}', x);

// The first message depends on why the delivery failed.
const OPENING: Record<Ndr['reason_code'], Record<Lang, string>> = {
  CUSTOMER_NOT_REACHABLE: {
    en: 'we could not reach you. When should we deliver again? Tell me the day and morning, afternoon or evening.',
    hi: 'हम आपसे संपर्क नहीं कर पाए। दोबारा कब भेजें? दिन और समय (सुबह, दोपहर, शाम) बताइए।',
    hinglish: 'hum aapse contact nahi kar paaye. Dobara kab bhejein? Din aur time (subah, dopahar, shaam) bataiye.',
    ta: 'உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் எப்போது அனுப்பலாம்? நாள் மற்றும் நேரம் (காலை, மதியம், மாலை) சொல்லுங்கள்.' },
  FUTURE_DELIVERY_REQUESTED: {
    en: 'you asked us to come later. Which day, and morning, afternoon or evening?',
    hi: 'आपने बाद में डिलीवरी के लिए कहा था। किस दिन और किस समय (सुबह, दोपहर, शाम)?',
    hinglish: 'aapne baad mein delivery ke liye kaha tha. Kis din aur kis time (subah, dopahar, shaam)?',
    ta: 'பிறகு டெலிவரி செய்யச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் (காலை, மதியம், மாலை)?' },
  ADDRESS_ISSUE: {
    en: 'the courier could not find your address. Please send the full address with house number, a landmark and pincode.',
    hi: 'कूरियर को आपका पता नहीं मिला। कृपया मकान नंबर, landmark और पिनकोड के साथ पूरा पता भेजें।',
    hinglish: 'courier ko aapka address nahi mila. Please house number, landmark aur pincode ke saath poora address bhejiye.',
    ta: 'கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. வீட்டு எண், landmark, பின்கோடு உடன் முழு முகவரியை அனுப்புங்கள்.' },
  CUSTOMER_REFUSED: {
    en: 'the delivery was not accepted. Do you still want it? Tell me a day and time, or say cancel.',
    hi: 'डिलीवरी स्वीकार नहीं हुई। क्या आपको यह अब भी चाहिए? दिन और समय बताइए, या "रद्द" लिखिए।',
    hinglish: 'delivery accept nahi hui. Kya aapko parcel chahiye? Din aur time bataiye, ya "cancel" likhiye.',
    ta: 'டெலிவரி ஏற்கப்படவில்லை. உங்களுக்கு இன்னும் வேண்டுமா? நாள் மற்றும் நேரம் சொல்லுங்கள், அல்லது "ரத்து" என்று எழுதுங்கள்.' },
  COD_NOT_READY: {
    en: 'cash was not ready at delivery. You can pay online, or tell me a day and time for cash delivery.',
    hi: 'डिलीवरी के समय नकद तैयार नहीं था। आप ऑनलाइन भुगतान कर सकते हैं, या नकद डिलीवरी के लिए दिन और समय बताइए।',
    hinglish: 'delivery ke time cash ready nahi tha. Online pay kar sakte hain, ya cash delivery ke liye din aur time bataiye.',
    ta: 'டெலிவரியின் போது பணம் தயாராக இல்லை. ஆன்லைனில் செலுத்தலாம், அல்லது பண டெலிவரிக்கு நாள், நேரம் சொல்லுங்கள்.' },
};
const HELLO: Record<Lang, string> = {
  en: 'Hi {name}, this is Dellivery for your {brand} order (Rs {amt} cash on delivery):',
  hi: 'नमस्ते {name}, आपके {brand} ऑर्डर (Rs {amt} कैश ऑन डिलीवरी) के लिए Dellivery से संदेश:',
  hinglish: 'Namaste {name}, aapke {brand} order (Rs {amt} cash on delivery) ke liye Dellivery se:',
  ta: 'வணக்கம் {name}, உங்கள் {brand} ஆர்டர் (Rs {amt} கேஷ் ஆன் டெலிவரி) பற்றி Dellivery:',
};
const FOOTER: Record<Lang, string> = {
  en: 'Reply STOP to opt out.', hi: 'संदेश बंद करने के लिए STOP लिखें।',
  hinglish: 'Message band karne ke liye STOP likhiye.', ta: 'செய்திகளை நிறுத்த STOP என அனுப்பவும்.',
};

export function opening(ndr: Ndr, lang: Lang): string {
  const hello = HELLO[lang].replace('{name}', ndr.customer.name.split(' ')[0]).replace('{brand}', ndr.brand).replace('{amt}', String(ndr.cod_amount));
  return `${hello} ${OPENING[ndr.reason_code][lang]} ${FOOTER[lang]}`;
}

export const openingQuestion = (ndr: Ndr, lang: Lang) => {
  const q = OPENING[ndr.reason_code][lang];
  return q[0].toUpperCase() + q.slice(1);
};

// Where things stand after something was written to the TMS.
export function statusText(done: Action, lang: Lang): string {
  const d = done.type === 'reattempt' ? `${formatDate(done.date, lang)}, ${SLOT[lang][done.slot]}` : '';
  const t: Record<string, Record<Lang, string>> = {
    reattempt: { en: `Your delivery is booked for ${d}.`, hi: `आपकी डिलीवरी ${d} के लिए तय है।`, hinglish: `Aapki delivery ${d} ke liye book hai.`, ta: `உங்கள் டெலிவரி ${d} அன்று பதிவாகியுள்ளது.` },
    address_update: { en: 'Your new address is saved.', hi: 'आपका नया पता सेव है।', hinglish: 'Aapka naya address save hai.', ta: 'உங்கள் புதிய முகவரி சேமிக்கப்பட்டது.' },
    prepaid: { en: 'A payment link has been sent so you can pay online.', hi: 'ऑनलाइन भुगतान का link भेज दिया गया है।', hinglish: 'Online payment ka link bhej diya gaya hai.', ta: 'ஆன்லைனில் செலுத்த payment link அனுப்பப்பட்டது.' },
    rto: { en: 'This delivery is cancelled and the parcel is being returned.', hi: 'यह डिलीवरी रद्द है और पार्सल वापस भेजा जा रहा है।', hinglish: 'Yeh delivery cancel hai aur parcel return ho raha hai.', ta: 'இந்த டெலிவரி ரத்து செய்யப்பட்டு பார்சல் திருப்பி அனுப்பப்படுகிறது.' },
  };
  return t[done.type]?.[lang] ?? '';
}

// Facts about this customer's own parcel only, taken from the TMS record for this conversation.
export function detailsText(ndr: Ndr, lang: Lang): string {
  const items = ndr.items.map((i) => `${i.name} x${i.qty}`).join(', ') || '-';
  const where = `${ndr.address.city} ${ndr.address.pincode}`;
  const t: Record<Lang, string> = {
    en: `Your ${ndr.brand} parcel (tracking number ${ndr.awb}): ${items}, Rs ${ndr.cod_amount}, going to ${where}.`,
    hi: `आपका ${ndr.brand} पार्सल (tracking number ${ndr.awb}): ${items}, Rs ${ndr.cod_amount}, पता ${where}।`,
    hinglish: `Aapka ${ndr.brand} parcel (tracking number ${ndr.awb}): ${items}, Rs ${ndr.cod_amount}, address ${where}.`,
    ta: `உங்கள் ${ndr.brand} பார்சல் (tracking number ${ndr.awb}): ${items}, Rs ${ndr.cod_amount}, முகவரி ${where}.`,
  };
  return t[lang];
}

// Repeats the choice back before anything is written.
export function confirmText(a: Action, lang: Lang): string {
  const d = a.type === 'reattempt' ? `${formatDate(a.date, lang)}, ${SLOT[lang][a.slot]}` : '';
  const ad = a.type === 'address_update' ? `${a.address.line1}, ${a.address.landmark}, ${a.address.city} ${a.address.pincode}` : '';
  const t: Record<string, Record<Lang, string>> = {
    reattempt: { en: `Deliver on ${d}. Is that correct?`, hi: `${d} को डिलीवरी करें। क्या यह सही है?`, hinglish: `${d} ko delivery karein. Sahi hai?`, ta: `${d} அன்று டெலிவரி. சரியா?` },
    address_update: { en: `New address: ${ad}. Is that correct?`, hi: `नया पता: ${ad}। क्या यह सही है?`, hinglish: `Naya address: ${ad}. Sahi hai?`, ta: `புதிய முகவரி: ${ad}. சரியா?` },
    prepaid: { en: 'Switch to online payment and send you a payment link. Is that correct?', hi: 'ऑनलाइन भुगतान पर बदलकर आपको payment link भेजें। क्या यह सही है?', hinglish: 'Online payment pe switch karke payment link bhejein. Sahi hai?', ta: 'ஆன்லைன் பேமெண்ட்டுக்கு மாற்றி payment link அனுப்பலாமா?' },
    rto: { en: 'Cancel delivery and return the parcel. Is that correct?', hi: 'डिलीवरी रद्द करके पार्सल वापस भेज दें। क्या यह सही है?', hinglish: 'Delivery cancel karke parcel return karein. Sahi hai?', ta: 'டெலிவரியை ரத்து செய்து பார்சலைத் திருப்பி அனுப்பவா?' },
  };
  return t[a.type][lang];
}

export function doneText(a: Action, lang: Lang): string {
  const d = a.type === 'reattempt' ? `${formatDate(a.date, lang)}, ${SLOT[lang][a.slot]}` : '';
  const t: Record<string, Record<Lang, string>> = {
    reattempt: { en: `Done. Your delivery is booked for ${d}.`, hi: `हो गया। आपकी डिलीवरी ${d} के लिए तय है।`, hinglish: `Ho gaya. Aapki delivery ${d} ke liye book hai.`, ta: `முடிந்தது. உங்கள் டெலிவரி ${d} அன்று பதிவு செய்யப்பட்டது.` },
    address_update: { en: 'Done. Your address is updated.', hi: 'हो गया। आपका पता अपडेट कर दिया है।', hinglish: 'Ho gaya. Aapka address update ho gaya hai.', ta: 'முடிந்தது. உங்கள் முகவரி புதுப்பிக்கப்பட்டது.' },
    prepaid: { en: 'Done. You will receive a payment link to pay online.', hi: 'हो गया। आपको ऑनलाइन भुगतान का link मिलेगा।', hinglish: 'Ho gaya. Aapko online payment ka link milega.', ta: 'முடிந்தது. ஆன்லைனில் செலுத்த payment link வரும்.' },
    rto: { en: 'Done. The delivery is cancelled. Thank you.', hi: 'हो गया। डिलीवरी रद्द कर दी गई है। धन्यवाद।', hinglish: 'Ho gaya. Delivery cancel kar di hai. Thank you.', ta: 'முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது. நன்றி.' },
  };
  return t[a.type][lang];
}
