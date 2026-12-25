// Every sentence the agent can say, in four languages. Fixed templates mean the agent
// cannot invent a discount or a refund, and replies cost nothing.
import type { Action, Lang, Ndr, Reason, Slot, Topic } from './types.ts';
import { allowedDates } from './dates.ts';
import type { Tone } from './config.ts';

const SLOT: Record<Lang, Record<Slot, string>> = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
  hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
  ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
};
const LOCALE: Record<Lang, string> = { en: 'en-IN', hi: 'hi-IN', hinglish: 'en-IN', ta: 'ta-IN' };

export const formatSlot = (slot: Slot, lang: Lang) => SLOT[lang][slot];

export const formatDate = (date: string, lang: Lang) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

type Key =
  | 'askSlot' | 'askDate' | 'badDate' | 'askAddress' | 'askLine1' | 'askLandmark' | 'askPincode'
  | 'badPincode' | 'unservedPincode' | 'askAgain' | 'redirect' | 'noPromise' | 'abuse' | 'optOut'
  | 'handoff' | 'slotOver' | 'writeFailed' | 'noInfo' | 'reminder' | 'yesNo' | 'noOffer' | 'sure' | 'welcome';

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
  slotOver: {
    en: 'Sorry, that time today is already over. You can choose: {x}. Which one?',
    hi: 'माफ़ कीजिए, आज का वह समय निकल चुका है। आप चुन सकते हैं: {x}। कौन सा?',
    hinglish: 'Sorry, aaj ka woh time nikal chuka hai. Aap chun sakte hain: {x}. Kaunsa?',
    ta: 'மன்னிக்கவும், இன்றைய அந்த நேரம் முடிந்துவிட்டது. நீங்கள் தேர்வு செய்யலாம்: {x}. எது?' },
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
  noInfo: {
    en: 'I do not have that information. I have passed your question to our team. {x}',
    hi: 'मेरे पास यह जानकारी नहीं है। आपका सवाल हमारी टीम को भेज दिया है। {x}',
    hinglish: 'Mere paas yeh information nahi hai. Aapka sawaal hamari team ko bhej diya hai. {x}',
    ta: 'அந்தத் தகவல் என்னிடம் இல்லை. உங்கள் கேள்வியை எங்கள் குழுவிடம் அனுப்பியுள்ளேன். {x}' },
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
  welcome: {
    en: 'You are welcome. {x}',
    hi: 'आपका स्वागत है। {x}',
    hinglish: 'Aapka swagat hai. {x}',
    ta: 'நன்றி. {x}' },
  yesNo: {
    en: 'Please reply Yes to confirm, or tell me what to change.',
    hi: 'पुष्टि के लिए "हाँ" लिखें, या बताइए क्या बदलना है।',
    hinglish: 'Confirm karne ke liye "Haan" likhiye, ya batayein kya badalna hai.',
    ta: 'உறுதிப்படுத்த "ஆம்" என பதிலளிக்கவும், அல்லது எதை மாற்ற வேண்டும் என்று சொல்லுங்கள்.' },
};

// Short Tamil dates end in a dot, so a sentence ending in one would get two.
export const say = (key: Key, lang: Lang, x = '') => TEXT[key][lang].replace('{x}', () => x).replace('..', '.');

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
// The courier's remark says exactly what went wrong, so the first question can too.
// These are our own words: the raw remark is never sent to the customer.
const OPENING_BY_REMARK: Record<string, Record<Lang, string>> = {
  'Pincode mismatch': {
    en: 'the pincode does not match your address. Please send the full address with house number, a landmark and the correct pincode.',
    hi: 'पिनकोड आपके पते से मेल नहीं खाता। कृपया मकान नंबर, landmark और सही पिनकोड के साथ पूरा पता भेजें।',
    hinglish: 'pincode aapke address se match nahi karta. Please house number, landmark aur sahi pincode ke saath poora address bhejiye.',
    ta: 'பின்கோடு உங்கள் முகவரியுடன் பொருந்தவில்லை. வீட்டு எண், landmark, சரியான பின்கோடு உடன் முழு முகவரியை அனுப்புங்கள்.' },
  'Address incomplete, house number missing': {
    en: 'the house number is missing from your address. Please send the full address with house number, a landmark and pincode.',
    hi: 'आपके पते में मकान नंबर नहीं है। कृपया मकान नंबर, landmark और पिनकोड के साथ पूरा पता भेजें।',
    hinglish: 'aapke address mein house number nahi hai. Please house number, landmark aur pincode ke saath poora address bhejiye.',
    ta: 'உங்கள் முகவரியில் வீட்டு எண் இல்லை. வீட்டு எண், landmark, பின்கோடு உடன் முழு முகவரியை அனுப்புங்கள்.' },
  'Could not locate, landmark needed': {
    en: 'the courier could not find your address and needs a landmark. Please send the full address with house number, a landmark and pincode.',
    hi: 'कूरियर को आपका पता नहीं मिला, पास का landmark चाहिए। कृपया मकान नंबर, landmark और पिनकोड के साथ पूरा पता भेजें।',
    hinglish: 'courier ko aapka address nahi mila, landmark chahiye. Please house number, landmark aur pincode ke saath poora address bhejiye.',
    ta: 'கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை, ஒரு landmark தேவை. வீட்டு எண், landmark, பின்கோடு உடன் முழு முகவரியை அனுப்புங்கள்.' },
  'Customer says not ordered': {
    en: 'the courier was told this was not ordered. Someone at home may have ordered it. Do you want it? Tell me a day and time, or say cancel.',
    hi: 'कूरियर को बताया गया कि यह ऑर्डर नहीं किया गया था। हो सकता है घर में किसी ने किया हो। क्या आपको यह चाहिए? दिन और समय बताइए, या "रद्द" लिखिए।',
    hinglish: 'courier ko bataya gaya ki yeh order nahi kiya tha. Shayad ghar mein kisi ne kiya ho. Kya aapko parcel chahiye? Din aur time bataiye, ya "cancel" likhiye.',
    ta: 'இது ஆர்டர் செய்யப்படவில்லை என்று கூரியரிடம் சொல்லப்பட்டது. வீட்டில் யாராவது ஆர்டர் செய்திருக்கலாம். உங்களுக்கு வேண்டுமா? நாள் மற்றும் நேரம் சொல்லுங்கள், அல்லது "ரத்து" என்று எழுதுங்கள்.' },
};
const openingBody = (ndr: Ndr, lang: Lang) => (OPENING_BY_REMARK[ndr.courier_remark ?? ''] ?? OPENING[ndr.reason_code])[lang];

const HELLO: Record<Lang, string> = {
  en: 'Hi {name}, this is Dellivery for your {brand} order (Rs {amt} cash on delivery):',
  hi: 'नमस्ते {name}, आपके {brand} ऑर्डर (Rs {amt} कैश ऑन डिलीवरी) के लिए Dellivery से संदेश:',
  hinglish: 'Namaste {name}, aapke {brand} order (Rs {amt} cash on delivery) ke liye Dellivery se:',
  ta: 'வணக்கம் {name}, உங்கள் {brand} ஆர்டர் (Rs {amt} கேஷ் ஆன் டெலிவரி) பற்றி Dellivery:',
};
// Brands with "tone": "formal" in config/brands.json.
const FORMAL_HELLO: Record<Lang, string> = {
  en: 'Dear {name}, this is Dellivery for your {brand} order (Rs {amt} cash on delivery):',
  hi: 'आदरणीय {name}, आपके {brand} ऑर्डर (Rs {amt} कैश ऑन डिलीवरी) के लिए Dellivery से संदेश:',
  hinglish: 'Aadarniya {name}, aapke {brand} order (Rs {amt} cash on delivery) ke liye Dellivery se:',
  ta: 'அன்புள்ள {name}, உங்கள் {brand} ஆர்டர் (Rs {amt} கேஷ் ஆன் டெலிவரி) பற்றி Dellivery:',
};
const FOOTER: Record<Lang, string> = {
  en: 'Reply STOP to opt out.', hi: 'संदेश बंद करने के लिए STOP लिखें।',
  hinglish: 'Message band karne ke liye STOP likhiye.', ta: 'செய்திகளை நிறுத்த STOP என அனுப்பவும்.',
};

export function opening(ndr: Ndr, lang: Lang, tone: Tone = 'standard'): string {
  const hello = (tone === 'formal' ? FORMAL_HELLO : HELLO)[lang].replace('{name}', ndr.customer.name.split(' ')[0]).replace('{brand}', ndr.brand).replace('{amt}', String(ndr.cod_amount));
  return `${hello} ${openingBody(ndr, lang)} ${FOOTER[lang]}`;
}

export const openingQuestion = (ndr: Ndr, lang: Lang) => {
  const q = openingBody(ndr, lang);
  return q[0].toUpperCase() + q.slice(1);
};

// A short reminder of what we still need, for use after answering a question.
const NUDGE: Record<Lang, string> = {
  en: 'Which day and time should we deliver?',
  hi: 'किस दिन और किस समय डिलीवरी करें?',
  hinglish: 'Kis din aur kis time delivery karein?',
  ta: 'எந்த நாள், எந்த நேரம் டெலிவரி செய்யலாம்?',
};
// A wrong address comes first: a day is no use until the courier can find the door.
export const nudge = (ndr: Ndr, lang: Lang, done?: Action) =>
  ndr.reason_code === 'ADDRESS_ISSUE' && done?.type !== 'address_update' ? say('askAddress', lang) : NUDGE[lang];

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

// Why the last attempt failed, as the courier reported it. The courier's raw notes are never shown.
const REASON: Record<Reason, Record<Lang, string>> = {
  CUSTOMER_NOT_REACHABLE: { en: 'they could not reach you', hi: 'आपसे संपर्क नहीं हो पाया', hinglish: 'aapse contact nahi ho paaya', ta: 'உங்களைத் தொடர்பு கொள்ள முடியவில்லை' },
  ADDRESS_ISSUE: { en: 'they could not find the address', hi: 'पता नहीं मिला', hinglish: 'address nahi mila', ta: 'முகவரியைக் கண்டுபிடிக்க முடியவில்லை' },
  CUSTOMER_REFUSED: { en: 'the parcel was not accepted', hi: 'पार्सल स्वीकार नहीं किया गया', hinglish: 'parcel accept nahi hua', ta: 'பார்சல் ஏற்கப்படவில்லை' },
  FUTURE_DELIVERY_REQUESTED: { en: 'a later delivery was requested', hi: 'बाद में डिलीवरी के लिए कहा गया था', hinglish: 'baad mein delivery ke liye kaha gaya tha', ta: 'பிறகு டெலிவரி செய்யக் கேட்கப்பட்டது' },
  COD_NOT_READY: { en: 'the cash was not ready', hi: 'नकद तैयार नहीं था', hinglish: 'cash ready nahi tha', ta: 'பணம் தயாராக இல்லை' },
};

// What was last saved, and the delivery day if one is booked. A saved address or a payment link
// does not book a delivery (the TMS still shows no next attempt), and does not cancel one either.
export interface Saved { done?: Action; booked?: Action }
export const isSettled = ({ done, booked }: Saved) => Boolean(booked) || done?.type === 'reattempt' || done?.type === 'rto';

function whereText(ndr: Ndr, lang: Lang, saved: Saved): string {
  const { done, booked } = saved;
  if (!isSettled(saved)) return notBookedText(ndr, lang, done);
  const both = booked && (done?.type === 'address_update' || done?.type === 'prepaid') ? [done, booked] : [done ?? booked];
  return both.map((a) => statusText(a!, lang)).join(' ');
}

// "Where is my parcel?" while no delivery day is booked: say so, and say why.
function notBookedText(ndr: Ndr, lang: Lang, done?: Action): string {
  const why = REASON[ndr.reason_code][lang];
  if (done) {
    const t: Record<Lang, string> = {
      en: 'Your delivery is not yet rescheduled, because no new day is booked.',
      hi: 'आपकी डिलीवरी अभी दोबारा तय नहीं हुई है, क्योंकि नया दिन अभी तय नहीं है।',
      hinglish: 'Aapki delivery abhi reschedule nahi hui hai, kyunki naya din abhi book nahi hai.',
      ta: 'உங்கள் டெலிவரி இன்னும் மறுபடி திட்டமிடப்படவில்லை, ஏனெனில் புதிய நாள் இன்னும் பதிவாகவில்லை.' };
    return `${statusText(done, lang)} ${t[lang]}`;
  }
  const t: Record<Lang, string> = {
    en: `Your delivery is not yet rescheduled. The courier's last attempt failed because ${why}, and no new day is booked.`,
    hi: `आपकी डिलीवरी अभी दोबारा तय नहीं हुई है। कूरियर की पिछली कोशिश सफल नहीं हुई क्योंकि ${why}, और नया दिन अभी तय नहीं है।`,
    hinglish: `Aapki delivery abhi reschedule nahi hui hai. Courier ki pichli koshish fail hui kyunki ${why}, aur naya din abhi book nahi hai.`,
    ta: `உங்கள் டெலிவரி இன்னும் மறுபடி திட்டமிடப்படவில்லை. கூரியரின் கடந்த முயற்சி தோல்வியடைந்த காரணம்: ${why}. புதிய நாள் இன்னும் பதிவாகவில்லை.` };
  return t[lang];
}

// Answers about this customer's own parcel. Every fact comes from the NDR and the TMS shipment.
// Nothing else is available here, so nothing else can leak: no other orders, staff or company data.
export function answer(topic: Topic, ndr: Ndr, shipment: { address: Ndr['address']; payment_mode: string }, lang: Lang, saved: Saved = {}): string {
  if (topic === 'time') return whereText(ndr, lang, saved);
  const items = ndr.items.map((i) => `${i.name} x${i.qty}`).join(', ') || '-';
  const { address } = shipment;
  const where = `${address.line1}, ${address.city} ${address.pincode}`;
  const b = ndr.brand, amt = ndr.cod_amount, awb = ndr.awb, name = ndr.customer.name;
  const last4 = ndr.customer.phone.slice(-4), why = REASON[ndr.reason_code][lang];
  const days = allowedDates().map((d) => formatDate(d, lang)).join(', ');
  const online = shipment.payment_mode.toUpperCase().startsWith('PREPAID');
  const t: Partial<Record<Topic, Record<Lang, string>>> = {
    name: { en: `The parcel is booked in the name ${name}.`, hi: `पार्सल ${name} के नाम पर है।`, hinglish: `Parcel ${name} ke naam par hai.`, ta: `பார்சல் ${name} என்ற பெயரில் உள்ளது.` },
    phone: { en: `The phone number on this order ends in ${last4}.`, hi: `इस ऑर्डर का फ़ोन नंबर ${last4} पर ख़त्म होता है।`, hinglish: `Is order ka phone number ${last4} par end hota hai.`, ta: `இந்த ஆர்டரின் தொலைபேசி எண் ${last4} என முடிகிறது.` },
    address: { en: `Delivery address: ${where}.`, hi: `डिलीवरी का पता: ${where}।`, hinglish: `Delivery address: ${where}.`, ta: `டெலிவரி முகவரி: ${where}.` },
    sender: {
      en: `You ordered from ${b}. Dellivery is the company delivering it, and this chat is from Dellivery.`,
      hi: `आपने ${b} से ऑर्डर किया है। डिलीवरी Dellivery कर रही है, और यह चैट Dellivery की है।`,
      hinglish: `Aapne ${b} se order kiya hai. Delivery Dellivery kar rahi hai, aur yeh chat Dellivery ki hai.`,
      ta: `நீங்கள் ${b}-இல் ஆர்டர் செய்தீர்கள். Dellivery நிறுவனம் டெலிவரி செய்கிறது, இந்த சாட் Dellivery-யிலிருந்து.` },
    amount: online
      ? { en: `The order amount is Rs ${amt}, set to online payment.`, hi: `ऑर्डर की राशि Rs ${amt} है, ऑनलाइन भुगतान के लिए।`, hinglish: `Order amount Rs ${amt} hai, online payment ke liye.`, ta: `ஆர்டர் தொகை Rs ${amt}, ஆன்லைன் பேமெண்ட்.` }
      : { en: `The amount is Rs ${amt}, to be paid in cash when the parcel arrives.`, hi: `राशि Rs ${amt} है, जो पार्सल मिलने पर नकद देनी है।`, hinglish: `Amount Rs ${amt} hai, parcel milne par cash dena hai.`, ta: `தொகை Rs ${amt}, பார்சல் வரும்போது பணமாகச் செலுத்த வேண்டும்.` },
    items: { en: `Your ${b} parcel has: ${items}.`, hi: `आपके ${b} पार्सल में: ${items}।`, hinglish: `Aapke ${b} parcel mein: ${items}.`, ta: `உங்கள் ${b} பார்சலில்: ${items}.` },
    tracking: {
      en: `Your Dellivery tracking number is ${awb}. I do not have a separate ${b} order ID.`,
      hi: `आपका Dellivery tracking number ${awb} है। ${b} का अलग order ID मेरे पास नहीं है।`,
      hinglish: `Aapka Dellivery tracking number ${awb} hai. ${b} ka alag order ID mere paas nahi hai.`,
      ta: `உங்கள் Dellivery tracking number ${awb}. ${b}-இன் தனி order ID என்னிடம் இல்லை.` },
    reason: { en: `The courier reported that ${why}.`, hi: `कूरियर के अनुसार, ${why}।`, hinglish: `Courier ke hisaab se ${why}.`, ta: `கூரியர் தகவலின்படி, ${why}.` },
    options: {
      en: `We can deliver on ${days}, in the morning, afternoon or evening.`,
      hi: `हम ${days} को सुबह, दोपहर या शाम में डिलीवरी कर सकते हैं।`,
      hinglish: `Hum ${days} ko subah, dopahar ya shaam mein deliver kar sakte hain.`,
      ta: `${days} ஆகிய நாட்களில் காலை, மதியம் அல்லது மாலை டெலிவரி செய்யலாம்.` },
    hour: {
      en: 'I can book a morning, afternoon or evening slot, but not an exact hour.',
      hi: 'मैं सुबह, दोपहर या शाम का समय तय कर सकता हूँ, पर सटीक घंटा नहीं बता सकता।',
      hinglish: 'Main subah, dopahar ya shaam ka slot book kar sakta hoon, par exact time nahi bata sakta.',
      ta: 'காலை, மதியம் அல்லது மாலை நேரத்தைப் பதிவு செய்யலாம், ஆனால் சரியான மணி நேரம் சொல்ல முடியாது.' },
    refund: { en: say('noOffer', 'en').trim(), hi: say('noOffer', 'hi').trim(), hinglish: say('noOffer', 'hinglish').trim(), ta: say('noOffer', 'ta').trim() },
    bot: {
      en: 'I am an automated assistant from Dellivery. If you want a person, just say so.',
      hi: 'मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ। किसी व्यक्ति से बात करनी हो तो बताइए।',
      hinglish: 'Main Dellivery ka automated assistant hoon. Kisi insaan se baat karni ho toh bataiye.',
      ta: 'நான் Dellivery-யின் தானியங்கி உதவியாளர். ஒரு நபருடன் பேச வேண்டுமெனில் சொல்லுங்கள்.' },
    private: {
      en: 'Sorry, I cannot share that. I can only share details of your own order.',
      hi: 'माफ़ कीजिए, यह जानकारी नहीं दे सकता। मैं सिर्फ़ आपके अपने ऑर्डर की जानकारी दे सकता हूँ।',
      hinglish: 'Sorry, yeh share nahi kar sakta. Main sirf aapke apne order ki details de sakta hoon.',
      ta: 'மன்னிக்கவும், அதைப் பகிர முடியாது. உங்கள் சொந்த ஆர்டர் விவரங்களை மட்டுமே தர முடியும்.' },
    summary: {
      en: `Your ${b} parcel (tracking number ${awb}): ${items}, Rs ${amt}. Address: ${where}.`,
      hi: `आपका ${b} पार्सल (tracking number ${awb}): ${items}, Rs ${amt}। पता: ${where}।`,
      hinglish: `Aapka ${b} parcel (tracking number ${awb}): ${items}, Rs ${amt}. Address: ${where}.`,
      ta: `உங்கள் ${b} பார்சல் (tracking number ${awb}): ${items}, Rs ${amt}. முகவரி: ${where}.` },
  };
  // "human" and "other" go to the ops team, and the agent says so.
  return t[topic]?.[lang] ?? '';
}

// Repeats the choice back before anything is written.
export function confirmText(a: Action, lang: Lang): string {
  const d = a.type === 'reattempt' ? `${formatDate(a.date, lang)}, ${SLOT[lang][a.slot]}` : '';
  const ad = a.type === 'address_update' ? `${a.address.line1}, ${a.address.landmark}, ${a.address.city} ${a.address.pincode}` : '';
  const t: Record<string, Record<Lang, string>> = {
    reattempt: { en: `Deliver on ${d}. Is that correct?`, hi: `${d} को डिलीवरी करें। क्या यह सही है?`, hinglish: `${d} ko delivery karein. Sahi hai?`, ta: `${d} அன்று டெலிவரி. சரியா?` },
    address_update: { en: `New address: ${ad}. Is that correct?`, hi: `नया पता: ${ad}। क्या यह सही है?`, hinglish: `Naya address: ${ad}. Sahi hai?`, ta: `புதிய முகவரி: ${ad}. சரியா?` },
    prepaid: { en: 'Switch to online payment and send you a payment link. Is that correct?', hi: 'ऑनलाइन भुगतान पर बदलकर आपको payment link भेजें। क्या यह सही है?', hinglish: 'Online payment pe switch karke payment link bhejein. Sahi hai?', ta: 'ஆன்லைன் பேமெண்ட்டுக்கு மாற்றி payment link அனுப்பலாமா?' },
    rto: { en: 'I can cancel this delivery and return the parcel. Shall I cancel it?', hi: 'मैं यह डिलीवरी रद्द करके पार्सल वापस भेज सकता हूँ। क्या रद्द कर दूँ?', hinglish: 'Main yeh delivery cancel karke parcel return kar sakta hoon. Cancel kar doon?', ta: 'இந்த டெலிவரியை ரத்து செய்து பார்சலைத் திருப்பி அனுப்பலாம். ரத்து செய்யவா?' },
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
