'use strict';
// 網頁上顯示的文字，和管理頁選的介面語言、色系。
(() => {
  const PK = (globalThis.PK ??= {});
  if (!PK.contentFrame.active) return;
  const { TAG, send } = PK.contentFrame;
  const { t, useLocale } = PK.i18n;
  const { refreshShadowStyle, setTheme } = PK.contentUi;

  // 擴充功能重新載入或更新後，舊頁面裡的這支腳本再叫 chrome.i18n 會丟例外，但網頁上的卡片、清單和計時器還在跑，所以文字先取好放著。
  // 管理頁換了語言時，loadDisplay() 會用新的語言重取一次。
  // 要放網頁文字或錯誤訊息的，先把 $1 原樣留著，顯示時再用 formatText() 換成實際的值。
  function buildText() {
    return {
      errExtReloaded: t('cs_err_ext_reloaded'),
      errNoResponse: t('cs_err_no_response'),
      extName: t('ext_name'),
      save: t('cs_save'),
      cancel: t('cs_cancel'),

      bannerSaveTitle: t('cs_banner_save_title'),
      bannerUpdateTitle: t('cs_banner_update_title'),
      bannerUpdateExtraTitle: t('cs_banner_update_extra_title'),
      bannerSaveExtraTitle: t('cs_banner_save_extra_title'),
      bannerExtraTitle: t('cs_banner_extra_title'),
      bannerFormTitle: t('cs_banner_form_title'),
      bannerAlso: t('cs_banner_also', '$1'),
      otherField: t('cs_other_field'),
      formSaved: t('cs_form_saved'),
      formChanged: t('cs_form_changed'),
      wrongFill: t('cs_wrong_fill'),
      labelsTitle: t('cs_labels_title'),
      labelsHint: t('cs_labels_hint'),
      labelsSave: t('cs_labels_save'),
      labelsTyped: t('cs_labels_typed'),
      labelsNone: t('cs_labels_none'),
      labelsSaved: t('cs_labels_saved'),
      bannerUsername: t('cs_banner_username'),
      bannerPassword: t('cs_banner_password'),
      bannerShow: t('cs_banner_show'),
      bannerHide: t('cs_banner_hide'),
      bannerNever: t('cs_banner_never'),
      bannerNo: t('cs_banner_no'),
      bannerUpdate: t('cs_banner_update'),
      bannerNeverDone: t('cs_banner_never_done', '$1'),
      bannerEdit: t('cs_banner_edit'),
      bannerPasswordKept: t('cs_banner_password_kept'),
      saveFailed: t('cs_save_failed', '$1'),
      passwordUpdated: t('cs_password_updated'),
      passwordSaved: t('cs_password_saved'),
      extraSaved: t('cs_extra_saved'),

      generateFailed: t('cs_generate_failed', '$1'),
      generateNoField: t('cs_generate_no_field'),
      generateTooLong: t('cs_generate_too_long', '$1'),
      generateFilledCopied: t('cs_generate_filled_copied'),
      generateFilled: t('cs_generate_filled'),

      dropdownLocked: t('cs_dropdown_locked'),
      dropdownChooseAccount: t('cs_dropdown_choose_account', t('ext_name')),
      dropdownGenerate: t('cs_dropdown_generate'),
      dropdownGenerateHint: t('cs_dropdown_generate_hint'),
      dropdownGenerateShort: t('cs_dropdown_generate_short'),
      dropdownGenerateShortHint: t('cs_dropdown_generate_short_hint', '$1'),
      dropdownLimitMax: t('cs_dropdown_limit_max', '$1'),
      dropdownLimitMaxPlain: t('cs_dropdown_limit_max_plain', '$1'),
      dropdownLimitPlain: t('cs_dropdown_limit_plain'),
      dropdownNoUsername: t('cs_dropdown_no_username'),
      noAccounts: t('pop_empty'),
      uiBlocked: t('cs_ui_blocked'),
      confirmInsecure: t('cs_confirm_insecure'),
      confirmFrame: t('cs_confirm_frame', '$1'),
      confirmFrameUnknown: t('cs_confirm_frame_unknown'),
      confirmFill: t('cs_confirm_fill'),
      fillInsecure: t('cs_fill_insecure'),

      clickCooldown: t('cs_click_cooldown'),
      clickAfterLogout: t('cs_click_after_logout'),
      clickMissedStop: t('cs_click_missed_stop', '$1'),
      clickButtonFallback: t('cs_click_button_fallback'),
      clickDone: t('cs_click_done', '$1'),
      clickNotFound: t('cs_click_not_found'),
      clickEmptyField: t('cs_click_empty_field'),

      pickHint: t('cs_pick_hint'),
      pickUntrustedFrame: t('cs_pick_untrusted_frame'),
      pickCardFailed: t('cs_pick_card_failed', '$1'),
      pickTitle: t('cs_pick_title'),
      pickButton: t('cs_pick_button'),
      pickNoText: t('cs_pick_no_text'),
      pickWhen: t('cs_pick_when'),
      pickNoteNoAccount: t('cs_pick_note_no_account'),
      pickNoteAutofillOff: t('cs_pick_note_autofill_off'),
      pickAfterFill: t('cs_pick_after_fill'),
      pickOnLoad: t('cs_pick_on_load'),
      pickSaved: t('cs_pick_saved'),

      fillNoFields: t('cs_fill_no_fields'),
      fillFailed: t('cs_fill_failed'),
    };
  }

  // 換語言時換掉裡面的字，不換整個物件，別的檔才拿得到新的
  const TEXT = buildText();

  // 用函式當替換值，網頁文字裡有 $& 這種寫法時才不會被當成特殊符號
  function formatText(template, value) {
    return template.replace(/\$1/g, () => value);
  }

  // 選「跟著系統」時，系統切換深淺色，網頁上的畫面也跟著換。先照系統畫，問到使用者選的再換。
  let themeChoice = 'system';
  const applyTheme = () => setTheme(PK.theme.resolveTheme(themeChoice));
  applyTheme();
  PK.theme.onSystemChange(() => {
    if (themeChoice === 'system') applyTheme();
  });

  let displayAsked = 0;

  // 存在 storage.local，網頁裡讀不到（見 key-store.js），所以問背景程式。
  // 已經畫在網頁上的卡片不會重寫文字，下一次出現的就是新語言。
  async function loadDisplay() {
    const asked = ++displayAsked;
    const res = await send({ type: 'display.current' });
    if (!res.ok) throw new Error(res.error);
    // 連續換兩次時，先問的可能比較晚回（要載入翻譯檔），只用最後問的那一次
    if (asked !== displayAsked) return;
    useLocale(res.data.locale, res.data.messages);
    Object.assign(TEXT, buildText());
    refreshShadowStyle();
    themeChoice = PK.theme.normalizeChoice(res.data.theme);
    applyTheme();
  }

  // 拿不到就先照瀏覽器的語言和系統的深淺色，畫面還是看得懂
  const followDisplay = () =>
    loadDisplay().catch((err) => console.warn(TAG, '問不到指定的語言和色系，先照瀏覽器和系統', err)); // i18n-ignore：給開發者看的

  PK.contentTexts = { TEXT, followDisplay, formatText };

  followDisplay();
})();
