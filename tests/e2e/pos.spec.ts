import { cart, expect, openPos, product, test } from './fixtures'
import { IDS } from './ids'

/** Parcours existants du POS : ils doivent rester verts à chaque lot. */

test('le POS exige une connexion', async ({ page }) => {
  await page.goto('/pos')
  await expect(page).toHaveURL(/\/login$/)
})

test('refuse un mauvais mot de passe', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Email').fill('caisse@test.local')
  await page.getByLabel('Mot de passe').fill('faux')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page.getByText('Invalid login credentials')).toBeVisible()
})

test('filtre les produits et calcule le panier', async ({ page }) => {
  await openPos(page)

  await page.getByRole('button', { name: 'Boissons' }).first().click()
  await expect(product(page, 'Riz au poulet')).toBeHidden()
  await page.getByRole('button', { name: 'Tous' }).first().click()

  await product(page, 'Riz au poulet').click()
  await product(page, 'Riz au poulet').click()
  await product(page, 'Jus de mangue').click()
  await expect(cart(page).getByText(/^5\s400 FDJ$/)).toBeVisible()
})

test('encaisse une vente à emporter en espèces', async ({ page, mockState }) => {
  await openPos(page)
  await product(page, 'Riz au poulet').click()
  await cart(page).getByRole('button', { name: 'Sélectionner table' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'À emporter' }).click()

  await cart(page).getByRole('button', { name: 'Encaisser' }).click()
  const dialog = page.getByRole('dialog')
  const confirm = dialog.getByRole('button', { name: 'Confirmer l’encaissement' })
  await expect(confirm).toBeDisabled()
  await dialog.getByRole('spinbutton').fill('5000')
  await expect(dialog.getByText(/^2\s700 FDJ$/)).toBeVisible()

  // Aucune imprimante configurée : le ticket s'ouvre dans une fenêtre de secours.
  const ticket = page.waitForEvent('popup')
  await confirm.click()
  await expect((await ticket).getByText('Ticket client')).toBeVisible()
  await expect(page.getByText('Commande #1 encaissée')).toBeVisible()

  const { orders, order_items, payments } = await mockState()
  expect(orders).toMatchObject([{ order_type: 'TAKEAWAY', status: 'PAID', total: 2300 }])
  expect(order_items).toMatchObject([{ product_name: 'Riz au poulet', quantity: 1, total: 2300 }])
  expect(payments).toMatchObject([{ method: 'CASH', amount: 2300, received_amount: 5000, change_amount: 2700 }])
})

test('envoie une table en cuisine puis l’encaisse', async ({ page, mockState }) => {
  await openPos(page)
  await product(page, 'Jus de mangue').click()
  await cart(page).getByPlaceholder(/Note/).fill('sans sucre')
  await cart(page).getByRole('button', { name: 'Sélectionner table' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Table 1' }).click()

  const kitchenTicket = page.waitForEvent('popup')
  await cart(page).getByRole('button', { name: 'Cuisine' }).click()
  await expect((await kitchenTicket).getByText(/sans sucre/i)).toBeVisible()
  expect((await mockState()).orders).toMatchObject([{ status: 'SENT_TO_KITCHEN', table_id: IDS.table }])

  await cart(page).getByRole('button', { name: 'Encaisser' }).click()
  await cart(page).getByRole('button', { name: 'Waafi' }).click()
  await cart(page).getByRole('button', { name: 'Encaisser' }).click()
  await expect(page.getByText('Commande #1 payée')).toBeVisible()

  const { orders, payments } = await mockState()
  expect(orders).toMatchObject([{ status: 'PAID' }])
  expect(payments).toMatchObject([{ method: 'WAAFI', amount: 800 }])
})

test('annule une commande envoyée en cuisine', async ({ page, mockState }) => {
  await openPos(page)
  await product(page, 'Jus de mangue').click()
  await cart(page).getByRole('button', { name: 'Sélectionner table' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Table 1' }).click()
  await cart(page).getByRole('button', { name: 'Cuisine' }).click()

  await cart(page).getByRole('button', { name: 'Annuler' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmer' }).click()
  await expect(page.getByText('Commande #1 annulée')).toBeVisible()
  expect((await mockState()).orders).toMatchObject([{ status: 'CANCELLED' }])
})

test('enregistre une sortie de caisse', async ({ page, mockState }) => {
  await openPos(page)
  await page.getByRole('button', { name: 'Sortie' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('spinbutton').fill('2000')
  await dialog.getByPlaceholder(/Achat pain/).fill('Achat pain')
  await dialog.getByRole('button', { name: 'Retirer de la caisse' }).click()
  await expect(page.getByText(/Sortie de 2\s000 FDJ enregistrée/)).toBeVisible()

  expect((await mockState()).cash_movements).toMatchObject([{ type: 'CASH_OUT', amount: 2000, reason: 'Achat pain' }])
})
