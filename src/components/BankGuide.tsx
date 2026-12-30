// src/components/BankGuide.tsx
// [Echo] 題庫製作指南 — 提供可複製的 AI prompt,教使用者用 ChatGPT/NotebookLM 生題庫
import { useState } from 'react';
import { Modal } from './Modal';
import { Copy, X } from 'lucide-react';
import '../styles/visual-bank.css';

interface Props { onClose: () => void; }

const FORMAT_BLOCK = `{
  "bankId": "唯一英文識別碼",
  "displayName": "簡短顯示名",
  "name": "完整題庫名稱",
  "author": "你的名字",
  "description": "一句話說明",
  "questions": [
    {
      "id": "q1",
      "source": "第3章 3.2 節",
      "question": "題目文字",
      "options": ["選項A", "選項B", "選項C", "選項D"],
      "answer": 0,
      "explanation": "簡短說明"
    },
    {
      "id": "e1",
      "type": "essay",
      "source": "第5章 風險管理",
      "question": "開放式問題",
      "options": [],
      "answer": 0,
      "rubric": "評分要點:需提到X、Y、Z"
    }
  ]
}`;

const RULES_OUTPUT = `**輸出規則**
- 整份回覆只有一個 JSON,放在一個程式碼區塊裡,前後不要加說明
- 不要加來源標記(如 [1]、[2])

**格式**
${FORMAT_BLOCK}

**分批**
- 每次最多 25 題。還有題目沒輸出時,在 JSON 最外層加 "more": true;全部輸出完就填 "more": false
- 我說「繼續」時輸出下一批:id 接續編號,bankId 和 displayName 都跟第一批完全相同

**欄位**
- bankId 用能看出主題的英文,不要用範例裡的文字
- answer 是正確選項的索引,從 0 開始(第一個選項 = 0)
- id 不可重複:選擇題 q1、q2…,申論題 e1、e2…
- 申論題 options 填 [],answer 填 0,rubric 必填`;

// 已經有題目(考古題、講義習題):一字不改搬過來
export const COPY_PROMPT = `我會附上一份已經有題目和答案的檔案或照片。請把裡面的題目照抄成刷題題庫 JSON,不要自己出題。

${RULES_OUTPUT}

**照抄要求**
- 逐題照抄題目、選項和順序,保留原文的語言和用字,不新增、不改寫、不合併
- 選項前面的編號(A、B、①…)拿掉,其他照抄
- 答案只能取自檔案(包括另外附上的解答),不可以自己推測
- 找不到答案、答案不只一個、需要看圖表才能作答的題目,不要放進 questions;在 JSON 最外層用 "skipped" 列出,例如 "skipped": ["第7題:沒有答案", "第12題:需看圖"]
- 是非題的 options 填 ["對", "錯"]
- 題組共用的短文或說明,完整放進該題組每一題 question 的最前面
- 申論題的 rubric 照抄檔案裡的參考答案;沒有參考答案就略過,不要自己寫
- source 填原本的題號或頁碼,例如「第5題」
- explanation 只抄檔案裡有的詳解,沒有就填 ""`;

const RULES_MAKE = `${RULES_OUTPUT}

**出題數量**
- 全部使用繁體中文
- 目標:選擇題 50 題 + 申論題 10 題,教材不夠就少出一點,不要硬湊
- 詳解精簡,控制在 30 字內
- 每一題都要有 source,標明出自哪個章節、頁碼或段落標題`;

export const EXAM_PROMPT = `我會提供一份文件/教材。請根據內容製作刷題題庫 JSON。

${RULES_MAKE}

**出題要求**
- 貼近考點,難度依教材深度
- 錯誤選項要合理但可辨別,不要明顯荒謬
- 涵蓋文件各章節,不要集中在同一段
- 申論題的 rubric 要具體列出應提到的關鍵概念`;

export const LIFE_PROMPT = `我會提供一份資料(筆記/食譜/書摘等)。請根據內容製作問答遊戲題庫 JSON。

${RULES_MAKE}

**出題要求**
- 出題角度多元,不要只考死記:可考原理(為什麼)、判斷(某情況怎麼辦)、比較(A與B差別)、應用(換情境怎麼調整)
- 錯誤選項要合理但可辨別
- explanation 除了說明答案,盡量補一個有用的小知識
- 申論題設計成開放討論,rubric 列出合理的評分方向`;

export const BankGuide = ({ onClose }: Props) => {
  const [copyStatus, setCopyStatus] = useState({ label: '', text: '' });   // 記住是哪一顆，結果顯示在它下面

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus({ label, text: `已複製${label}。` });
    } catch {
      setCopyStatus({ label, text: '無法複製，請選取畫面上的文字後手動複製。' });
    }
  };

  const copyButton = (text: string, label: string) => (
    <>
      <button onClick={() => void copy(text, label)} className="guide-copy min-h-[44px]">
        <Copy size={13} aria-hidden="true" />複製{label}
      </button>
      <p role="status" className="guide-copy-status">{copyStatus.label === label ? copyStatus.text : ''}</p>
    </>
  );

  return (
    <Modal className="guide-overlay fixed inset-0 flex-col justify-end" titleId="guide-title" onClose={onClose}>
      <div className="guide-sheet max-w-md mx-auto w-full p-5 pb-10 max-h-[90vh] overflow-y-auto safe-bottom">
        <div className="bank-grabber" aria-hidden="true" />
        <div className="guide-header flex justify-between items-start">
          <div>
            <h2 className="guide-heading" id="guide-title">題庫指南</h2>
          </div>
          <button onClick={onClose} className="bank-close" aria-label="關閉題庫指南"><X size={20} aria-hidden="true" /></button>
        </div>
        <p className="guide-intro">
          最快的方法：到「題庫管理」照著畫面做。想自己調整指令時，再用下面的內容；回覆可以貼回「題庫管理」，也可以存成 JSON 檔上傳。
        </p>

        {/* 照抄現有題目 */}
        <div className="guide-card">
          <div className="guide-card-head">
            <span className="guide-card-title">已有題目</span>
            {copyButton(COPY_PROMPT, '照抄指令')}
          </div>
          <p className="guide-card-copy">適合考古題、講義習題。題目和答案照抄，不改寫。</p>
          <details><summary className="guide-summary">查看完整指令</summary><pre className="guide-format-code">{COPY_PROMPT}</pre></details>
        </div>

        {/* 考試導向 */}
        <div className="guide-card">
          <div className="guide-card-head">
            <span className="guide-card-title">考試 / 學科</span>
            {copyButton(EXAM_PROMPT, '學科指令')}
          </div>
          <p className="guide-card-copy">適合證照、考試、專業知識。出題嚴謹、貼近考點。</p>
          <details><summary className="guide-summary">查看完整指令</summary><pre className="guide-format-code">{EXAM_PROMPT}</pre></details>
        </div>

        {/* 生活知識導向 */}
        <div className="guide-card">
          <div className="guide-card-head">
            <span className="guide-card-title">生活 / 興趣</span>
            {copyButton(LIFE_PROMPT, '生活指令')}
          </div>
          <p className="guide-card-copy">適合食譜、書摘、興趣知識。出題活潑、角度多元。</p>
          <details><summary className="guide-summary">查看完整指令</summary><pre className="guide-format-code">{LIFE_PROMPT}</pre></details>
        </div>

        {/* 分批提示 */}
        <div className="guide-callout">
          <div className="guide-card-title">需要更多題目？</div>
          <p className="guide-card-copy">
            AI 一次大約只能寫 25 題。還有題目時，Echo 匯入後會提醒你回去輸入「繼續」，再複製、匯入下一批，會自動接成同一份。
          </p>
        </div>

        {/* 多題庫說明 */}
        <div className="guide-note">
          <div className="guide-card-title">一個檔案有多份題庫?</div>
          <p className="guide-card-copy">
            AI 有時會一次生出好幾份題庫,包在一個中括號 [ ] 的陣列裡。上傳後，Echo 會把同一個檔案裡的批次合成一份題庫。
          </p>
        </div>

        {/* 格式參考 */}
        <div className="guide-card guide-format-card">
          <div className="guide-card-head">
            <span className="guide-card-title">格式參考</span>
            {copyButton(FORMAT_BLOCK, '格式')}
          </div>
          <pre className="guide-format-code">{FORMAT_BLOCK}</pre>
        </div>
      </div>
    </Modal>
  );
};
