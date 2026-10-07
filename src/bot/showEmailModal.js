// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2021-2026 Lars Benedikt Kaesberg

const {ModalBuilder, TextInputBuilder, TextInputStyle, LabelBuilder, TextDisplayBuilder, MessageFlags} = require('discord.js');
const database = require("../database/Database");
const {getLocale, defaultLanguage} = require("../Language");
const {createSessionExpiredEmbed} = require("../utils/embeds");
const analytics = require("../utils/Analytics");

// Define hardcoded RIT email domains
const DEFAULT_RIT_DOMAINS = ['@rit.edu', '@g.rit.edu', '@mail.rit.edu'];

function isFullWildcard(domain) {
    const trimmed = domain.trim().replace('@', '')
    return /^[\*\.]+$/.test(trimmed)
}

function createPatternDescription(pattern) {
    return pattern.replace(/\*/g, '[any]')
}

function createExampleDomain(pattern) {
    const parts = pattern.split('.')
    const exampleWords = ['company', 'mail', 'example']
    let wordIndex = 0

    return parts.map(part => {
        if (part === '*') {
            const word = exampleWords[wordIndex % exampleWords.length]
            wordIndex++
            return word
        }
        return part
    }).join('.')
}

function formatDomain(domain, language, roleNames = []) {
    const trimmed = domain.trim()
    const withoutAt = trimmed.replace('@', '')

    let formatted
    if (!withoutAt.includes('*')) {
        formatted = `\`[name]${trimmed}\``
    } else {
        const pattern = '[name]@' + createPatternDescription(withoutAt)
        const example = 'name@' + createExampleDomain(withoutAt)
        formatted = getLocale(language, "emailModalDomainExample", pattern, example)
    }

    if (roleNames.length > 0) {
        formatted += ` → ${roleNames.join(', ')}`
    }

    return formatted
}

async function showEmailModal(interaction, guildId, guild = null) {
    if (!guildId) {
        await interaction.reply({ embeds: [createSessionExpiredEmbed(defaultLanguage, false)], flags: MessageFlags.Ephemeral }).catch(() => {})
        return false
    }

    analytics.capture({ event: 'verification_started', userId: interaction.user.id, guildId, guild })

    await database.getServerSettings(guildId, async serverSettings => {
        const language = serverSettings.language

        // Use RIT domains and ignores DB settings
        const domains = DEFAULT_RIT_DOMAINS;
        const domainRoles = serverSettings.domainRoles || {}
        const defaultRoles = serverSettings.defaultRoles || []
        const allowedEmails = serverSettings.allowedEmails || []

        const getRoleNames = (roleIds) => {
            if (!guild) return []
            return roleIds
                .map(id => {
                    const role = guild.roles.cache.get(id)
                    return role ? role.name : null
                })
                .filter(name => name !== null)
        }

        let headerText = getLocale(language, "emailModalHeader")

        const hasNoDomains = domains.length === 0
        const hasAnyFullWildcard = domains.some(d => isFullWildcard(d))
        const hasAllowedEmails = allowedEmails.length > 0
        const allDomainsAccepted = (!hasNoDomains && hasAnyFullWildcard) || (hasNoDomains && !hasAllowedEmails)
        const onlyEmailList = hasNoDomains && hasAllowedEmails

        const defaultRoleNames = getRoleNames(defaultRoles)

        const domainsWithSpecificRoles = Object.keys(domainRoles).filter(d => !isFullWildcard(d))
        const hasSpecificDomainRoles = domainsWithSpecificRoles.length > 0

        if (allDomainsAccepted) {
            headerText += `\n\n${getLocale(language, "emailModalAllDomainsAccepted")}`

            const baseRoleIds = [...defaultRoles]
            for (const domain of domains) {
                if (isFullWildcard(domain) && domainRoles[domain]) {
                    baseRoleIds.push(...domainRoles[domain])
                }
            }
            const uniqueBaseRoleIds = [...new Set(baseRoleIds)]
            const baseRoleNames = getRoleNames(uniqueBaseRoleIds)

            if (baseRoleNames.length > 0) {
                headerText += `\n${getLocale(language, "emailModalRolesAssigned")}: ${baseRoleNames.join(', ')}`
            }

            if (hasSpecificDomainRoles) {
                headerText += `\n\n📋 **Additional roles for specific domains:**`
                domainsWithSpecificRoles.forEach((domain) => {
                    const domainSpecificRoles = domainRoles[domain] || []
                    const roleNames = getRoleNames(domainSpecificRoles)
                    if (roleNames.length > 0) {
                        const domainDisplay = domain.replaceAll('*', '✱')
                        headerText += `\n• \`${domainDisplay}\` → +${roleNames.join(', ')}`
                    }
                })
            }
        } else if (onlyEmailList) {
            if (defaultRoleNames.length > 0) {
                headerText += `\n\n${getLocale(language, "emailModalRolesAssigned")}: ${defaultRoleNames.join(', ')}`
            }
        } else {
            headerText += `\n\n${getLocale(language, "emailModalAcceptedDomains")}`
            domains.forEach((domain, index) => {
                const domainSpecificRoles = domainRoles[domain] || []
                const allRoleIds = [...new Set([...domainSpecificRoles, ...defaultRoles])]
                const roleNames = getRoleNames(allRoleIds)

                const formatted = formatDomain(domain, language, roleNames)
                headerText += `\n${index + 1}. ${formatted}`
            })
        }

        if (hasAllowedEmails) {
            headerText += `\n\n${getLocale(language, "emailModalAllowedEmails", allowedEmails.length.toString())}`
        }

        if (serverSettings.verifyMessage !== "") {
            headerText += `\n\n${serverSettings.verifyMessage}`
        }

        if (serverSettings.logChannel !== "") {
            headerText += getLocale(language, "emailModalAdminWarning")
        }

        const modal = new ModalBuilder()
            .setCustomId(`emailModal:${guildId}`)
            .setTitle(getLocale(language, "emailModalTitle"))

        let placeholder = getLocale(language, "emailModalPlaceholder")
        const firstDomain = domains[0] || '@rit.edu'
        if (isFullWildcard(firstDomain)) {
            placeholder += 'rit.edu'
        } else if (firstDomain.includes('*')) {
            placeholder += 'example' + firstDomain.replace('@', '').replace('*', '')
        } else {
            placeholder += 'username' + firstDomain
        }

        const emailInput = new TextInputBuilder()
            .setCustomId('emailInput')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(placeholder)
            .setRequired(true)

        const emailLabel = new LabelBuilder()
            .setLabel(getLocale(language, "emailModalLabel"))
            .setTextInputComponent(emailInput)

        const headerDisplay = new TextDisplayBuilder().setContent(headerText)

        modal
            .addTextDisplayComponents(headerDisplay)
            .addLabelComponents(emailLabel)

        await interaction.showModal(modal).catch(() => {})
    })
    return true
}

module.exports = { showEmailModal }