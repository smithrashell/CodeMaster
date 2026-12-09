import React from "react";
import { Accordion, List, Text } from "@mantine/core";

export function FAQSection() {
  return (
    <Accordion variant="separated">
      <Accordion.Item value="what-is-codemaster">
        <Accordion.Control>What is CodeMaster?</Accordion.Control>
        <Accordion.Panel>
          <Text>
            CodeMaster is a Chrome extension that helps you master algorithms through personalized spaced repetition and data structure &amp; technique progression.
            It tracks your LeetCode progress and provides smart analytics to optimize your learning journey.
          </Text>
        </Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="how-does-recalibration-work">
        <Accordion.Control>How does the recalibration system work?</Accordion.Control>
        <Accordion.Panel>
          <Text mb="sm">
            The recalibration system helps you get back on track after taking a break from practicing. It uses:
          </Text>
          <List spacing="xs" size="sm">
            <List.Item><strong>Passive Decay:</strong> Gradually adjusts problem difficulty based on time away (90-day half-life)</List.Item>
            <List.Item><strong>Diagnostic Sessions:</strong> 5-problem assessments to recalibrate your skill level</List.Item>
            <List.Item><strong>Adaptive Sessions:</strong> Real-time adjustments based on your performance</List.Item>
          </List>
        </Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="box-levels">
        <Accordion.Control>What are box levels and how do they work?</Accordion.Control>
        <Accordion.Panel>
          <Text mb="sm">
            CodeMaster schedules reviews with FSRS. Each attempt updates how stable your memory of a problem is,
            and the box level shows how far out its next review is:
          </Text>
          <List spacing="xs" size="sm">
            <List.Item><strong>Box 1-2:</strong> New or recently missed - reviewed within days</List.Item>
            <List.Item><strong>Box 3-5:</strong> Learning - reviewed every one to eight weeks</List.Item>
            <List.Item><strong>Box 6-8:</strong> Mastered - reviewed every two to four months or longer. Box 8 is 120+ days.</List.Item>
            <List.Item>A solved problem moves out, and a missed one drops back. How far depends on how fast you solved it and how hard it felt.</List.Item>
          </List>
        </Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="pattern-ladders">
        <Accordion.Control>How does CodeMaster track my progress across topics?</Accordion.Control>
        <Accordion.Panel>
          <Text>
            Problems are organized into a grid of data structures crossed with techniques — for example, &quot;Array&quot; &times;
            &quot;Sliding Window.&quot; Each cell in that grid tracks its own difficulty and steps up or down as you solve
            problems in it, so you&apos;re always working at the right level for that specific combination.
            Mastery is tracked per data structure and per technique, so the Node Mastery page shows exactly which
            ones you&apos;ve built real command of and which still need attention.
          </Text>
        </Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="data-privacy">
        <Accordion.Control>Is my data private and secure?</Accordion.Control>
        <Accordion.Panel>
          <Text>
            Yes! All your data is stored locally in your browser using IndexedDB. CodeMaster does not send your problem history,
            session data, or any personal information to external servers. Your learning journey stays completely private on your device.
          </Text>
        </Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="welcome-back-modal">
        <Accordion.Control>Why am I seeing a Welcome Back modal?</Accordion.Control>
        <Accordion.Panel>
          <Text mb="sm">
            The Welcome Back modal appears when you return after an extended break (30+ days). It offers recalibration options:
          </Text>
          <List spacing="xs" size="sm">
            <List.Item><strong>Gentle (30-90 days):</strong> Resume or take a diagnostic session</List.Item>
            <List.Item><strong>Moderate (90-365 days):</strong> Diagnostic session or adaptive first session</List.Item>
            <List.Item><strong>Major (365+ days):</strong> Comprehensive recalibration recommended</List.Item>
          </List>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}
