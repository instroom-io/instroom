"use client"

import { useState } from "react"
import styles from "@/components/landing-page.module.css"
import { FAQS } from "@/lib/faqs"

export function FaqSection({ asPage = false }: { asPage?: boolean }) {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <section className={`${styles.faq} ${styles.secOdd}`} id="faq">
      <div className={styles.containerMd}>
        <div className={styles.sectionHeader}>
          {asPage ? <h1>Questions you&apos;re probably asking.</h1> : <h2>Questions you&apos;re probably asking.</h2>}
        </div>
        <div className={styles.faqList}>
          {FAQS.map((faq, index) => (
            <div key={index} className={`${styles.faqItem} ${open === index ? styles.open : ""}`}>
              <button className={styles.faqQ} onClick={() => setOpen(open === index ? null : index)}>
                <span>{faq.q}</span>
                <span className={styles.faqQIcon}>+</span>
              </button>
              {open === index && <div className={styles.faqA}>{faq.a}</div>}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
