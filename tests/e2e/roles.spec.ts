import { button, cart, expect, login, product, signIn, test } from './fixtures'
import { IDS } from './ids'

test('un serveur prend les commandes, sans encaisser ni ouvrir le dashboard', async ({ page, mockState }) => {
    await signIn(page, 'serveur@test.local')
    await expect(page).toHaveURL(/\/pos$/)
    await expect(page.getByText('Serveur Test')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sortie' })).toHaveCount(0)

    await product(page, 'Jus de mangue').click()
    await expect(button(page, 'Encaisser')).toHaveCount(0)
    await button(page, 'Sélectionner table').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Table 1' }).click()
    await button(page, 'Cuisine').click()
    await expect(page.getByText('Commande #1 envoyée')).toBeVisible()
    await expect(cart(page).getByText('#1')).toBeVisible()
    await expect(button(page, 'Encaisser')).toHaveCount(0)
    await expect(button(page, 'Annuler')).toHaveCount(0)
    expect((await mockState()).orders).toMatchObject([{ status: 'SENT_TO_KITCHEN', created_by: IDS.waiterProfile }])

    await page.goto('/dashboard/products')
    await expect(page).toHaveURL(/\/pos$/)
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect(page).toHaveURL(/\/login$/)
})

test('un compte désactivé n’ouvre ni le dashboard ni la caisse', async ({ page }) => {
    await signIn(page, 'desactive@test.local')
    await expect(page.getByRole('heading', { name: 'Compte désactivé' })).toBeVisible()
    await page.goto('/pos')
    await expect(page.getByRole('heading', { name: 'Compte désactivé' })).toBeVisible()
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect(page).toHaveURL(/\/login$/)
})

test('le gérant gère toujours son catalogue, ses tables et ses réglages', async ({ page, mockState }) => {
    await login(page)
    const dialog = page.getByRole('dialog')

    await page.goto('/dashboard/categories')
    await page.getByRole('button', { name: 'Nouvelle catégorie' }).click()
    await dialog.getByLabel('Nom *').fill('Desserts')
    await dialog.locator('button[type=submit]').click()
    await expect(page.getByText('Catégorie créée')).toBeVisible()

    await page.goto('/dashboard/products')
    await page.getByRole('row', { name: /Riz au poulet/ }).getByRole('button').first().click()
    await dialog.getByLabel('Prix (FDJ) *').fill('2400')
    await dialog.locator('button[type=submit]').click()
    await expect(page.getByText('Produit mis à jour')).toBeVisible()

    await page.goto('/dashboard/tables')
    await page.getByRole('button', { name: 'Nouvelle table' }).click()
    await dialog.getByLabel('Nom *').fill('Terrasse')
    await dialog.locator('button[type=submit]').click()
    await expect(page.getByText('Table créée')).toBeVisible()

    await page.goto('/dashboard/settings')
    await page.getByRole('button', { name: /Enregistrer/ }).first().click()
    await expect(page.getByText(/enregistrés/)).toBeVisible()

    const state = await mockState()
    expect(state.categories.map(({ name }) => name)).toContain('Desserts')
    expect(state.products.find(({ id }) => id === IDS.rice)).toMatchObject({ price: 2400 })
    expect(state.restaurant_tables.map(({ name }) => name)).toContain('Terrasse')
})

test('inscription : un nom déjà pris se corrige, puis le restaurant et son gérant sont créés ensemble', async ({ page, mockState }) => {
    await page.goto('/register')
    await page.getByLabel('Votre nom complet').fill('Nouvelle Gérante')
    await page.locator('#restaurantName').fill('Resto Test')
    await page.getByLabel('Email').fill('nouvelle@test.local')
    await page.getByLabel('Mot de passe').fill('mot-de-passe-de-test')
    await page.getByRole('button', { name: 'Créer mon restaurant' }).click()
    await expect(page.getByText('Un restaurant porte déjà ce nom. Choisissez-en un autre.')).toBeVisible()
    expect((await mockState()).restaurants).toHaveLength(2)

    await page.locator('#restaurantName').fill('Chez Nouvelle')
    await page.getByRole('button', { name: 'Créer mon restaurant' }).click()
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
    const { restaurants, profiles } = await mockState()
    const created = restaurants.find(({ slug }) => slug === 'chez-nouvelle')
    expect(profiles.at(-1)).toMatchObject({ restaurant_id: created?.id, full_name: 'Nouvelle Gérante', role: 'OWNER' })
})
